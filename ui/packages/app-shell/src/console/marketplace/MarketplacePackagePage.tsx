/**
 * Marketplace Package Detail Page.
 *
 * Shows full package metadata + readme + approved version list. Provides
 * an "Install" button that opens a dialog with environment picker. When this
 * environment holds an older version, the same button reads "Update" and opens
 * the same dialog as an UPDATE dialog (objectui#12146). Where install-local is
 * the install door and the package's manifest permits more than one install
 * mode, the page offers the choice and reads the door's answer
 * (objectui#12288, ADR-0131 D6).
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Input,
  Checkbox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  RadioGroup,
  RadioGroupItem,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@object-ui/components';
import { ArrowLeft, ExternalLink, Download, AlertCircle, Package, Trash2, MoreHorizontal, CheckCircle2, Database, Loader2, Info } from 'lucide-react';
import { useWorkspaceAdminStatus } from '@object-ui/auth';
import { formatDate } from '@object-ui/core';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { useDisplayLocale } from '@object-ui/i18n';
import { useServedAppLabel } from '../../hooks/useServedAppLabel.js';
import { useAdapter, useHasNotificationProvider } from '@object-ui/react';
import { PackageIcon } from './PackageIcon.js';
import { MarkdownText } from './MarkdownText.js';
import { VersionReleaseNotes } from './VersionReleaseNotes.js';
import { PluginDisclosure } from './PluginDisclosure.js';
import { ObjectExtensionDisclosure, needsPlatformAcknowledgment, type ObjectExtensionsReading } from './ObjectExtensionDisclosure.js';
import { MarketplaceAccessDenied } from './MarketplaceAccessDenied.js';
import { MarketplaceResolving } from './MarketplaceResolving.js';
import { MarketplaceDisabled } from './MarketplaceDisabled.js';
import { MarketplaceNotLoadedReason } from './MarketplaceRowActions.js';
import { localizePackage } from './usePackageL10n.js';
import { compareVersionPrecedence, isNewerVersion } from './versionPrecedence.js';
import { updateTarget } from './installState.js';
import { prereleaseOfferOf } from './prereleaseOffer.js';
import { UpdateAvailableBadge } from './UpdateAvailableBadge.js';
import {
  getMarketplacePackage,
  getRunningPackage,
  getServedPackageBody,
  declaredInstallModesOf,
  installPackage,
  getInstallNamespace,
  installLocal,
  uninstallLocal,
  listLocalInstalls,
  listCloudEnvironments,
  listInstallableOrgIds,
  cloudConsoleUrl,
  getCloudInstallationInfo,
  reseedSampleData,
  purgeSampleData,
  reseedLocalSampleData,
  purgeLocalSampleData,
  countLocalSampleData,
  type MarketplaceDetailResponse,
  type CloudEnvironment,
  type LocalInstallEntry,
  type LocalInstallMode,
  type LocalInstallStrippedLock,
  type RunningPackage,
  type CloudInstallationInfo,
  type CloudUnmanagedCopyInfo,
  type EarlierSampleData,
  type KeptSampleRows,
  type OpenAddress,
} from './marketplaceApi.js';
import { keptSampleTexts, purgeResultNote } from './keptSampleTexts.js';
import { useHostedSampleData } from './useHostedSampleData.js';
import { EarlierSampleDataPrompt, SampleDataNotLoadedNotice, type EarlierSampleDataChoice } from './EarlierSampleDataPrompt.js';
import { UnmanagedCopyAction, UnmanagedCopyBadge } from './UnmanagedCopyInstalled.js';
import { useInstallRefusal, type InstallRefusal } from './installRefusal.js';
import { useInstallCheck } from './installCheck.js';
import { InstallRefusalText, PlatformUnmetNote, VersionUnfitBadge, VersionUnfitNote } from './InstallRefusalNote.js';
import { useProtocolCheckSkippedText } from './protocolCheckSkipped.js';
import { ProtocolCheckSkippedNote } from './ProtocolCheckSkippedNote.js';
import { OpenAddressesNote } from './OpenAddressesNote.js';
import { NeededRecordsNote } from './NeededRecordsNote.js';
import { extensionsBeyondPackage, installPreviewOf, sampleRecordsForLocale, suggestedGrantLabel, type InstallPreview } from './installPreview.js';
import { languageName, seedLanguageDiffers, useInstallConfirmReadings } from './installConfirmReadings.js';
import {
  forgetSampleData,
  noteServedSampleCount,
  rememberSampleData,
  sampleDataGeneration,
  sampleDataNotice,
  sampleDataOutcome,
  sampleRecordsLoaded,
  takeClearConfirmRequest,
  type SampleDataOutcome,
} from './sampleDataNotice.js';
import { SampleDataLeaveBanner } from './SampleDataLeaveBanner.js';
import { getCloudBase, getCloudHomeUrl, getRuntimeConfig, isMarketplaceEnabled } from '../../runtime-config.js';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';
import { useMetadata } from '../../providers/MetadataProvider.js';
import { findByName, servedObjectLabel } from '../../hooks/useNavTargetLabel.js';
import { readObjectsByName } from '../../hooks/useObjectPresence.js';
import { appRouteSegment, filterActiveApps } from '../../utils/index.js';
import { waitForServedApp, type ServedApp } from './waitForServedApp.js';
import { readServedInstallation } from './waitForServedInstallation.js';
import { InstallElapsedHint, ServedInstallNote, useInstallLocalProgress, useServedInstallation } from './InstallProgress.js';
import { newInstallProgressId } from './installLocalProgress.js';
import { SuggestedBindingsPanel, type SuggestedBindingsStrings } from '../../components/SuggestedBindingsPanel.js';
import { FramedNotInForceReason } from '../../views/setup/positions/NotInForceReason.js';
import { ConnectorCredentialsStep } from './ConnectorCredentialsStep.js';
import type { SuggestedBinding } from '../../services/suggestedBindingsApi.js';
import { suggestedSetLabel, usePackagePermissionSets } from '../../components/suggestedSetLabel.js';
import { errorCodeIs } from '@object-ui/types';
import { readTargetNamespaceRefusal } from './targetNamespaceRefusal.js';
import { MarketplaceNamespaceGate } from './MarketplaceNamespaceGate.js';
import { effectiveSolutionType, readListingTaxonomy } from './marketplaceTaxonomy.js';
import { DetailLanguagesGroup } from './MarketplaceLanguages.js';
import { SCHEMA_UPGRADE_CONFIRMATION_REQUIRED, schemaUpgradeRefusalOf, useSchemaUpgradePlan } from './schemaUpgradePlan.js';
import { SchemaUpgradeFindings } from './SchemaUpgradeFindings.js';
import { ClosedSetsNote } from './ClosedSetsNote.js';
import { closedSetsOf, type ClosedPermissionSet } from './closedSets.js';
import { MissingCapabilitiesNote } from './MissingCapabilitiesNote.js';
import { missingCapabilitiesOf, type MissingCapabilities } from './missingCapabilities.js';
import { FlowAddressesNote, type InstallAdvisories } from './FlowAddressesNote.js';
import { UniqueRulesNote } from './UniqueRulesNote.js';
import { InstallConfirmFindings } from './InstallConfirmFindings.js';
import { ACCESS_UPGRADE_CONFIRMATION_REQUIRED, confirmationsWith, installConfirmActionKey, installConfirmRefusalOf, installConfirmUnreadableKey, type InstallConfirmations, type InstallConfirmRefusal } from './installConfirmations.js';

/**
 * Whether a cloud install lands in the environment this console renders, read
 * off the same two facts `installPackage` routes on. With a cloud base the
 * install goes through the same-origin `/cloud-connection/install` proxy, which
 * installs into the environment the HOSTNAME names and never reads the picked
 * id. Without one it goes to the control plane for the picked environment,
 * which is this one only when the runtime named it as its own.
 */
function installLandsInThisEnvironment(selectedEnv: string): boolean {
  if (getCloudBase()) return true;
  const currentEnvId = getRuntimeConfig().defaultEnvironmentId;
  return !!currentEnvId && currentEnvId === selectedEnv;
}

/**
 * objectui#12087 — after an install into THIS environment, the page waits for
 * the runtime to serve the package's app before it refreshes the metadata
 * cache. `served` carries the first app of the package a user can open, or
 * `null` when every one is inactive or hidden. `version` is the one the install
 * answer names, so "Check again" waits for the same version (objectui#12098).
 */
type DeployState =
  | { phase: 'waiting'; manifestId: string; version: string | undefined; updatedTo: string | null }
  | { phase: 'served'; manifestId: string; version: string | undefined; updatedTo: string | null; app: ServedApp | null }
  | { phase: 'timeout'; manifestId: string; version: string | undefined; updatedTo: string | null };

/**
 * objectui#12146 — what the dialog is doing, fixed when it opens. `null` is an
 * install (the dialog as it always was); otherwise an update of the copy this
 * environment holds, from the version the page reads as installed to the
 * latest one, both already on the page ("Installed · v3.1.0", "Update
 * available → v4.0.1"). Fixed at open rather than derived per render: the
 * update's own success flips the installed version to the latest, and the
 * dialog that reports it must not turn back into an install dialog.
 */
type DialogUpdate = { from: string; to: string } | null;

/**
 * The major version of a version `isNewerVersion` already accepted, so a
 * SemVer 2.0.0 string by then: its leading numeric identifier.
 */
function majorOf(version: string): number {
  return Number(version.trim().split('.')[0]);
}

/**
 * `活动 (4), 订单 (1)` — the objects an install note names, each with its
 * count. Each object is named by its label in the reader's language
 * (objectstack#39802), its machine name only when no label is known.
 */
function objectCountList(
  items: readonly { object: string; count: number }[],
  labelOf: (object: string) => string,
): string {
  return items.map((o) => `${labelOf(o.object)} (${o.count})`).join(', ');
}

/** The side panel's entry for a version, the target of the dialog's release-notes link. */
function versionEntryId(version: string): string {
  return `marketplace-version-${version}`;
}

/**
 * ADR-0090 D5 — a package's suggested audience bindings ("this app suggests
 * granting SET to Everyone") on this page, with the deployment's decision on
 * each. Accept/dismiss/revoke need `manage_metadata` server-side; the panel
 * renders nothing for a caller without it (the list answers 403).
 *
 * The prompt, the toasts and the state lines name the set by its label
 * (`suggestedSetLabel`), read from the package's own sets as this runtime
 * serves them. The read is made on mount, as the panel's own read of the
 * suggestions is, so a mount drawn after an install reads what it registered.
 */
function PackageSuggestedBindings({
  packageId,
  packageName,
  className,
}: {
  packageId: string;
  /** The package as this page names it; the Grant question names it (objectstack#39472). */
  packageName: string;
  className?: string;
}) {
  const { t } = useObjectTranslation();
  const sets = usePackagePermissionSets(packageId);
  const set = (s: SuggestedBinding) => suggestedSetLabel(s, sets);
  const strings: SuggestedBindingsStrings = {
    describe: (s) =>
      t(s.anchor === 'guest' ? 'marketplace.suggestedBindings.promptGuest' : 'marketplace.suggestedBindings.promptEveryone', { set: set(s) }),
    confirm: t('marketplace.suggestedBindings.confirm'),
    confirming: t('marketplace.suggestedBindings.confirming'),
    dismiss: t('marketplace.suggestedBindings.dismiss'),
    // Only a pending Everyone row offers Grant (a Guest row has no accept), so
    // the toast names that position in words, as the prompt does, never the
    // machine anchor (objectstack#39472).
    confirmedToast: (s) => t('marketplace.suggestedBindings.confirmedToast', { set: set(s) }),
    dismissedToast: (s) => t('marketplace.suggestedBindings.dismissedToast', { set: set(s) }),
    guestUnsupported: t('marketplace.suggestedBindings.guestUnsupported'),
    acceptedState: (s) => t('marketplace.suggestedBindings.acceptedState', { set: set(s) }),
    notInForceState: (s) => t('marketplace.suggestedBindings.notInForceState', { set: set(s) }),
    notInForceReason: (s) => <FramedNotInForceReason binding={s} />,
    dismissedState: (s) => t('marketplace.suggestedBindings.dismissedState', { set: set(s) }),
    revoke: t('marketplace.suggestedBindings.revoke'),
    revoking: t('marketplace.suggestedBindings.revoking'),
    revokedToast: (s) => t('marketplace.suggestedBindings.revokedToast', { set: set(s) }),
    reopen: t('marketplace.suggestedBindings.reopen'),
    reopening: t('marketplace.suggestedBindings.reopening'),
    reopenedToast: (s) => t('marketplace.suggestedBindings.reopenedToast', { set: set(s) }),
    // Grant gives every signed-in user the set at once, so it asks first and
    // names the position in words and the package (objectstack#39472, ruled A).
    grantConfirm: {
      title: (s) => t('marketplace.suggestedBindings.grantConfirmTitle', { set: set(s) }),
      body: (s) => t('marketplace.suggestedBindings.grantConfirmBody', { set: set(s), package: packageName }),
      confirm: t('marketplace.suggestedBindings.grantConfirmAction'),
      cancel: t('common.cancel'),
    },
  };
  return <SuggestedBindingsPanel packageId={packageId} strings={strings} className={className} />;
}

/**
 * The page under the frame that fetches its strings first — the
 * `marketplace` namespace (`MarketplaceNamespaceGate.tsx` says why).
 */
export function MarketplacePackagePage() {
  return (
    <MarketplaceNamespaceGate>
      <MarketplacePackagePageBody />
    </MarketplaceNamespaceGate>
  );
}

function MarketplacePackagePageBody() {
  const navigate = useNavigate();
  const { packageId, appName } = useParams<{ packageId?: string; appName?: string }>();
  const { isAdmin, isResolved } = useWorkspaceAdminStatus();
  const { t, language } = useObjectTranslation();
  const installRefusal = useInstallRefusal();
  const protocolCheckSkippedText = useProtocolCheckSkippedText();
  // Dates and numbers on this surface read the display locale; a bare
  // `toLocale*()` call used the MACHINE's locale (objectui#9909).
  const displayLocale = useDisplayLocale();
  const basePath = appName ? `/apps/${appName}` : '';
  const metadata = useMetadata();
  const { refresh: refreshMetadata, apps: servedApps } = metadata;
  const { objectLabel, packageName, packageDescription } = useObjectLabel();
  // The adapter `MetadataProvider` reads through: the deploy wait asks the
  // same `GET /meta/app` the cache would, without the cache persisting it.
  const adapter = useAdapter();
  const { appLabel } = useServedAppLabel();
  // The runtime's own answer, read once per render -- the same read the
  // catalog page makes (objectui#5504). `false` means this runtime mounts no
  // marketplace at all, so there is no package to fetch and nothing to
  // install from here. NEVER inferred from a failed request: see
  // `isMarketplaceEnabled()` for why a 404 is not evidence of it.
  const marketplaceEnabled = isMarketplaceEnabled();

  const [data, setData] = useState<MarketplaceDetailResponse | null>(null);
  // objectstack#45302 — the catalog answered that it lists no such package (404),
  // as it does for an app installed from a file: no failure of the read.
  const [unlisted, setUnlisted] = useState(false);
  // objectstack#48215 — an app with pre-releases only: the newest, which every
  // request below then names. `null` for an app with a release, whose requests
  // name no version, and while the answer on hand is another package's.
  const prereleaseOffer = useMemo(
    () => (data && (data.package?.id === packageId || data.package?.manifest_id === packageId)
      ? prereleaseOfferOf(data.package.latest_version, data.versions)
      : null),
    [data, packageId],
  );
  const offeredVersionId = prereleaseOffer?.id;
  // The listing's manifest id, which the installed-state probe reads an unmanaged
  // copy by; a listing that names none is read by the route's id.
  const listedManifestId = data ? (data.package?.manifest_id || packageId || '') : '';
  const probeManifestId = listedManifestId || (unlisted ? packageId ?? '' : '');
  // Seeded from the runtime flag rather than settled by the effect: a runtime
  // with no marketplace is not "loading" a package, it is done. Keeps the state
  // truthful even if the early return below is ever reordered -- a seeded
  // `true` with the fetch skipped would spin forever.
  //
  // Deliberately NOT `&& isAdmin`, even though objectui#5583 gates both fetches
  // on `isAdmin` as well. `isAdmin` reads `activeMember`, which AuthProvider
  // resolves asynchronously AFTER the session settles (`refreshActiveMember`),
  // so an admin whose adminship comes from the org member row renders once as a
  // non-admin before flipping. Seeding `false` there would leave that first
  // admin render with `loading: false` and no data -- i.e. the destructive
  // "failed to load" card, painted for a frame before the effect could raise
  // the flag again. `true` means "this runtime has a marketplace, so a package
  // answer is expected and none has arrived yet"; whether THIS viewer may see
  // it is the separate question answered by the guard above the branch.
  const [loading, setLoading] = useState(marketplaceEnabled);
  const [error, setError] = useState<string | null>(null);

  const [installOpen, setInstallOpen] = useState(false);
  const [dialogUpdate, setDialogUpdate] = useState<DialogUpdate>(null);
  // Set by the update dialog's release-notes link: the side-panel entry that
  // takes focus once the dialog has closed, in place of the button that opened
  // it. Ephemeral by design (AGENTS.md #8): it lives for one close.
  const focusOnCloseRef = useRef<string | null>(null);
  const [envs, setEnvs] = useState<CloudEnvironment[]>([]);
  const [envsLoading, setEnvsLoading] = useState(false);
  const [envsError, setEnvsError] = useState<string | null>(null);
  const [selectedEnv, setSelectedEnv] = useState<string>('');
  // env id -> installed version, for annotating the picker with each env's
  // current install state ("Installed v1.0.0" / "Update → v1.0.1"). Lets a
  // multi-env operator see at a glance where this app already lives and which
  // copies are out of date before choosing a target.
  const [envInstallMap, setEnvInstallMap] = useState<Record<string, string>>({});
  const [seedSampleData, setSeedSampleData] = useState(false);
  // PD4: a code-bearing package requires explicit acknowledgement of its
  // requested permissions before the install button is enabled.
  const [acknowledged, setAcknowledged] = useState(false);
  // objectstack#31542 — a package that changes a platform (`sys_*`) object
  // waits for this acknowledgment, in the install dialog and the local confirm.
  const [extensionsAcknowledged, setExtensionsAcknowledged] = useState(false);
  const [installing, setInstalling] = useState(false);
  // objectstack#32040 — the hosted unmanaged install's target namespace: the
  // control plane's default as read for one package (`null` while the read is
  // in flight), the value the operator edits, and the refusal drawn beside it.
  const [namespaceDefault, setNamespaceDefault] = useState<{ packageId: string; value: string | null } | null>(null);
  const [targetNamespace, setTargetNamespace] = useState('');
  const [namespaceError, setNamespaceError] = useState<string | null>(null);
  const namespaceInputRef = useRef<HTMLInputElement | null>(null);
  // `landed`: the package was installed, whatever `ok` says of what was asked.
  const [installResult, setInstallResult] = useState<{ ok: boolean; message: string; landed?: boolean; refusal?: InstallRefusal } | null>(null);
  const [deploy, setDeploy] = useState<DeployState | null>(null);
  // objectstack#41380 — when the open install request started, for its elapsed-time hint.
  const [installStartedAt, setInstallStartedAt] = useState<number | null>(null);
  // objectstack#40908 — the progress id of the local install running now; its
  // phase is read from the runtime while the install request is open.
  const [installProgressId, setInstallProgressId] = useState<string | null>(null);
  const installPhase = useInstallLocalProgress(installProgressId);
  // objectstack#41380 — an install into ANOTHER environment, until that environment serves it.
  const served = useServedInstallation();
  // Tracks whether the package has been installed into the current
  // environment via the cloud install path. Used to flip the primary
  // CTA from "Install to Cloud" → "Installed" so the user gets
  // immediate feedback after a successful install. Seeded from the
  // install response (which echoes the installation row) and from a
  // boot-time fetch of sys_package_installation for the current env.
  const [cloudInstalledVersion, setCloudInstalledVersion] = useState<string | null>(null);
  const [cloudInstall, setCloudInstall] = useState<CloudInstallationInfo | null>(null);
  // objectstack#39881 — an unmanaged copy of this package the hosted
  // environment holds (`UnmanagedCopyInstalled.tsx`): installed, as a copy.
  const [cloudCopy, setCloudCopy] = useState<CloudUnmanagedCopyInfo | null>(null);
  // objectstack#43811 — the addresses the app opens in `environmentId` to
  // callers who are not signed in: the control plane's install answer, else its
  // installation read. `null` until either answered; `openAddresses` itself is
  // `null` when they were not read. `readOnceServed` marks the read made after
  // the environment served the app (objectstack#44070): only its `null` is a
  // list that could not be read; any other is one that is not there yet.
  const [hostedOpen, setHostedOpen] = useState<{ environmentId: string; openAddresses?: OpenAddress[] | null; readOnceServed?: boolean } | null>(null);
  const [sampleDataBusy, setSampleDataBusy] = useState<'reseed' | 'purge' | null>(null);
  const [sampleDataMsg, setSampleDataMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // objectstack#39798 — an install that found an earlier install's sample rows, and the choice being carried out.
  const [earlierPrompt, setEarlierPrompt] = useState<{ manifestId: string; name: string; earlier: EarlierSampleData } | null>(null);
  const [earlierBusy, setEarlierBusy] = useState<EarlierSampleDataChoice | null>(null);
  // Set once the control plane refuses a cloud Re-seed / Purge with
  // `ENVIRONMENT_KERNEL_UNAVAILABLE` (cloud#2072): it registers no environment
  // kernel, a fact of this deployment's composition rather than a passing
  // fault, so neither action can succeed here and neither is offered again
  // (objectui#10432). Every other code leaves both actions enabled, as before.
  const [cloudSampleDataRefused, setCloudSampleDataRefused] = useState(false);

  // Local-install state (this runtime's own kernel — separate flow from cloud).
  const [localInstalls, setLocalInstalls] = useState<LocalInstallEntry[]>([]);
  // objectstack#45302 — whether the two readings of what is installed here have
  // answered: without the catalog's answer, "not found" waits for both. The
  // ledger's own failure is kept, since an unread ledger names nothing missing;
  // the cloud's probe answers a failure and "not installed" alike.
  const [localRead, setLocalRead] = useState<{ error: string | null } | null>(null);
  const [cloudProbedFor, setCloudProbedFor] = useState<string | null>(null);
  const [running, setRunning] = useState<{ id: string; row: RunningPackage | null } | null>(null);
  const [installingLocal, setInstallingLocal] = useState(false);
  // `unmanaged` is set when the answer was an unmanaged copy (ADR-0131 D6):
  // it carries the locks the copy dropped, and nothing is registered under the
  // package's id, so there are no install-time suggestions to surface.
  // `credentials` is set on a managed install the running kernel loaded: its
  // connectors exist now, so the credential step reads which of their
  // credentials still need an administrator (ruling A on objectstack#27230).
  const [localResult, setLocalResult] = useState<{
    ok: boolean;
    message: string;
    // objectstack#47392 — a refused install, drawn in place of `message`.
    refusal?: InstallRefusal;
    unmanaged?: { strippedLocks: LocalInstallStrippedLock[] };
    credentials?: { packageId: string; note?: string };
    // objectstack#30326 — the install answer's `protocolCheckSkipped`, drawn:
    // installed, but its platform protocol range was not checked.
    protocolNote?: string;
    // objectstack#43415 — the addresses the answer says the app opens to
    // callers who are not signed in; `null` when it could not read them.
    openAddresses?: OpenAddress[] | null;
    // The permission sets this update left granting nothing (`closedSets.ts`).
    closedSets?: ClosedPermissionSet[];
    // objectstack#48202 — the services the app requires that this server does not run.
    missingCapabilities?: MissingCapabilities;
    // objectstack#44414 — the answer's own list: the flows whose short address this install ended.
    advisories?: InstallAdvisories;
    // objectstack#30323 — what the install answer's `seeded` says its sample
    // data run did: what it wrote, what it left as it was and what did not
    // load (`outcome`); the sample records the app holds after it (`count`,
    // `null` when none, so there is nothing to clear); and whether this was an
    // install over an existing one. Cleared once they are purged.
    sampleData?: { count: number | null; reinstall: boolean; outcome: SampleDataOutcome };
  } | null>(null);
  // objectstack#39802 — an object an install note names, by its label: the
  // served definition's own label (read in the active language), else the
  // bundle's, its machine name only when neither is known. Read by name
  // (objectstack#29121): only the objects the note names, never the registry.
  const noteObjectNames = localResult?.sampleData
    ? [...localResult.sampleData.outcome.outside, ...localResult.sampleData.outcome.noRowToUpdate].map((o) => o.object)
    : [];
  const noteObjects = readObjectsByName(metadata, noteObjectNames);
  const objectLabelOf = (name: string): string => {
    const label = servedObjectLabel({ name, label: findByName(noteObjects, name)?.label }, language, objectLabel);
    return typeof label === 'string' && label.trim() !== '' ? label : name;
  };
  // objectstack#30323 — the console's own confirm for a sample-data purge, in
  // place of the browser's: which install it purges. The count it draws for a
  // local purge is read when it is drawn (`localSampleCount` below), so a
  // count the runtime answers while it is open still reaches it.
  const [purgeConfirm, setPurgeConfirm] = useState<{ target: 'local' | 'cloud' | 'hosted' } | null>(null);
  // objectstack#43160 — the rows a purge would leave, by reason, from the same
  // read as the count.
  const [keptSamples, setKeptSamples] = useState<(KeptSampleRows & { manifestId: string }) | null>(null);
  // objectstack#30616 — bumped when the runtime's count of this page's local
  // install's sample rows lands in the session record, so the page draws it.
  const [, setSampleCountReads] = useState(0);
  const hasNotificationProvider = useHasNotificationProvider();
  // ADR-0131 D6 — the install modes the package's latest manifest declares,
  // read from the manifest install-local judges, and the operator's pick among
  // them. Both are kept with the package they belong to, so a page that moves
  // to another package never offers or sends the last one's.
  const [modesRead, setModesRead] = useState<{ packageId: string; modes: readonly LocalInstallMode[] | undefined } | null>(null);
  const [modePick, setModePick] = useState<{ packageId: string; mode: LocalInstallMode } | null>(null);
  // objectstack#30325 — what the install will add, read from the same manifest
  // answer as the modes, kept with its package. `preview: null` = the manifest
  // could not be read or is not a package body; no entry for this package yet
  // = still reading. The confirm in front of a local Install draws it.
  const [previewRead, setPreviewRead] = useState<{ packageId: string; preview: InstallPreview | null } | null>(null);
  const [confirmLocalOpen, setConfirmLocalOpen] = useState(false);
  // objectstack#39149, objectstack#39183 — a local install the runtime
  // stopped for a confirmation (unique scope, access upgrade or schema
  // upgrade, one at a time, in that order), kept with its package: the
  // refusal's own findings and what confirms them (`pending`), and the
  // confirmations the stopped request already carried (`sent`). The confirm in
  // front of the local Install draws the findings, and its button sends the
  // install again with `sent` and `pending`'s confirmation together: the door
  // records a confirmation only when the install goes through. Opening that
  // confirm from the page starts over.
  const [localConfirm, setLocalConfirm] = useState<{ packageId: string; pending: InstallConfirmRefusal; sent: InstallConfirmations } | null>(null);
  const localPending = localConfirm && localConfirm.packageId === packageId ? localConfirm : null;
  // objectstack#31542 — the platform-object acknowledgment is given for one
  // opening: however a surface closes (its own Close button included, which
  // bypasses `onOpenChange`), the next opening asks again.
  useEffect(() => {
    if (!installOpen && !confirmLocalOpen) setExtensionsAcknowledged(false);
  }, [installOpen, confirmLocalOpen]);
  // `undefined` until read, when the manifest declares none, or when it could
  // not be read: then no choice is drawn and no mode is sent, so the door's own
  // default and answer decide.
  const declaredModes = modesRead && modesRead.packageId === packageId ? modesRead.modes : undefined;
  // Starts unpicked: the spec ranks no permitted mode above another, so the
  // page does not pick one for the operator.
  const chosenMode: LocalInstallMode | '' = modePick && modePick.packageId === packageId ? modePick.mode : '';

  useEffect(() => {
    // `features.installLocal` is a genuinely separate deployment axis from
    // `features.marketplace` (a runtime can mount a local kernel install path
    // with no marketplace proxy at all), so it stays its own check rather than
    // being folded into the other two predicates.
    if (!getRuntimeConfig().features.installLocal) return;
    // Its only consumer is the `localInstall` match below, read by the content
    // branch AND by the marketplace-off local view (objectui#11627). Neither
    // is drawn for a viewer refused the admin surface, so firing for one would
    // be the same discarded-request class `2573ff434` closed for this page
    // (objectui#5620). `marketplaceEnabled` is deliberately NOT a gate any
    // more: on a runtime with no marketplace but a mounted install-local
    // surface, this answer is what decides whether the local menu is drawn.
    if (!isAdmin) return;
    let cancelled = false;
    (async () => {
      let unread: string | null = null;
      const items = await listLocalInstalls((e) => { unread = e instanceof Error ? e.message : String(e); });
      if (cancelled) return;
      setLocalInstalls(items);
      setLocalRead({ error: unread });
      // objectstack#30323 — the app's sample-data banner brought the installer
      // here to clear: its action asks for the confirm of the package whose
      // page it opens, so the confirm opens once the listing says that
      // package's sample data is still there.
      const requested = items.find((i) => i.withSampleData && !i.notLoaded && takeClearConfirmRequest(i.manifestId));
      if (requested) setPurgeConfirm({ target: 'local' });
    })();
    return () => { cancelled = true; };
  }, [packageId, localResult, isAdmin]);

  // ADR-0131 D6 — what the package permits is its manifest's `installModes`,
  // so the page reads the manifest the install door reads: the same path and
  // the same version (`latest`, the one `installLocal` installs when it names
  // none, or the pre-release it names). Where an install door takes a mode — install-local, or the hosted
  // environment's cloud-connection install, which hands it to the control
  // plane to judge — and only for a viewer the page serves.
  useEffect(() => {
    if (!packageId) return;
    if (!marketplaceEnabled) return;
    if (!isAdmin) return;
    if (!getRuntimeConfig().features.installLocal && !getCloudBase()) return;
    let cancelled = false;
    // `latest` is no answer about a pre-release: what it read does not stand.
    if (offeredVersionId) setPreviewRead(null);
    (async () => {
      try {
        // One read serves both: the modes it declares, and what it adds.
        const body = await getServedPackageBody(packageId, offeredVersionId);
        if (cancelled) return;
        setModesRead({ packageId, modes: declaredInstallModesOf(body) });
        setPreviewRead({ packageId, preview: installPreviewOf(body) });
      } catch {
        // No manifest to read: no choice and no mode, and the door decides.
        // The confirm says it could not read what the install adds.
        if (!cancelled) setPreviewRead({ packageId, preview: null });
      }
    })();
    return () => { cancelled = true; };
  }, [packageId, offeredVersionId, marketplaceEnabled, isAdmin]);

  // A choice only when the manifest permits more than one mode. One declared
  // mode is sent as declared, with no choice; none declared sends none.
  const offeredInstallModes = declaredModes && declaredModes.length > 1 ? declaredModes : null;
  const requestedInstallMode: LocalInstallMode | undefined = !declaredModes
    ? undefined
    : declaredModes.length === 1 ? declaredModes[0] : (chosenMode || undefined);
  // The hosted install (a cloud base, no install-local route: a hosted
  // environment's install-local door is reached only in process, after the
  // control plane grants an unmanaged copy) sends the same
  // resolved mode, except where the package permits nothing beyond `managed`:
  // that request stays the one every hosted install sent before the mode.
  const hostedModeDoor = !getRuntimeConfig().features.installLocal && !!getCloudBase();
  const hostedInstallMode: LocalInstallMode | undefined = hostedModeDoor && declaredModes?.some((m) => m !== 'managed')
    ? requestedInstallMode
    : undefined;

  // objectstack#32040 — an unmanaged hosted install (never an update) names
  // the namespace its copy takes: the field is drawn, pre-filled with the
  // control plane's default. A managed install draws no field and sends none.
  const namespaceFieldShown = installOpen && !dialogUpdate && hostedInstallMode === 'unmanaged';
  const namespaceLoading = namespaceFieldShown && namespaceDefault?.packageId !== packageId;

  // The schema upgrade verdict of a hosted install into an environment that
  // already holds the package (`schemaUpgradePlan.ts`): read on the
  // control-plane door while the dialog can still install, its findings
  // drawn in the dialog and its token sent with the install. The
  // tenant-runtime door (a cloud base) serves no plan route: there only the
  // refusal it relays shows findings, and the next click sends their token
  // (objectstack#39149).
  const pickedEnvHoldsPackage = getRuntimeConfig().defaultEnvironmentId && selectedEnv === getRuntimeConfig().defaultEnvironmentId
    ? cloudInstall !== null
    : !!envInstallMap[selectedEnv];
  const schemaUpgrade = useSchemaUpgradePlan({
    packageId,
    environmentId: selectedEnv,
    version: prereleaseOffer?.version,
    active: installOpen && !envsError && installResult?.ok !== true && deploy === null,
    installed: pickedEnvHoldsPackage,
    readable: !getCloudBase(),
  });
  const schemaUpgradePlan = schemaUpgrade.plan;
  // objectstack#42663 — a hosted install the control plane stopped over its
  // access findings, kept with the package and environment it was for. No plan
  // route answers these ahead of time, so only a refusal brings them: they are
  // drawn in the dialog and the next click sends their token. `answered` keeps
  // the token riding along once the control plane has moved on to the schema
  // refusal, with the findings no longer drawn.
  const [hostedAccess, setHostedAccess] = useState<{
    packageId: string;
    environmentId: string;
    refusal: Extract<InstallConfirmRefusal, { family: 'accessUpgrade' }>;
    answered: boolean;
  } | null>(null);
  const accessStop = hostedAccess && hostedAccess.packageId === packageId && hostedAccess.environmentId === selectedEnv ? hostedAccess : null;
  const accessPending = accessStop && !accessStop.answered ? accessStop.refusal : null;
  useEffect(() => {
    if (!namespaceFieldShown || !packageId) return;
    let cancelled = false;
    setNamespaceDefault(null);
    setTargetNamespace('');
    setNamespaceError(null);
    void getInstallNamespace(packageId).then((value) => {
      if (cancelled) return;
      // No default (unconfigured, unreachable, refused): the field stays empty
      // and a typed name still installs.
      setNamespaceDefault({ packageId, value });
      setTargetNamespace(value ?? '');
    });
    return () => { cancelled = true; };
  }, [namespaceFieldShown, packageId]);
  // A refused namespace returns focus to its field once the install settles
  // (the field is disabled while it runs), so the operator types another.
  useEffect(() => {
    if (namespaceError && !installing) namespaceInputRef.current?.focus();
  }, [namespaceError, installing]);

  // objectstack#45302 — what was installed, and what an action answered, on the
  // package this route showed before says nothing of the one it shows now.
  useEffect(() => {
    setCloudInstall(null);
    setCloudInstalledVersion(null);
    setLocalResult(null);
  }, [packageId]);

  // Seed cloud-install state so the primary CTA renders as "Installed" on
  // first paint instead of inviting another install.
  // NOTE: a tenant runtime (per-subdomain ObjectOS) has NO
  // `defaultEnvironmentId` — but getCloudInstallationInfo's same-origin
  // `/cloud-connection/installation` path resolves the env by hostname and
  // does not need an explicit id (only the cloud-control-plane path needs
  // one, and it no-ops on an empty id internally). So do NOT gate the probe
  // on `currentEnvId` — that left the detail CTA stuck on "Install to
  // cloud…" for every already-installed package in an env console.
  useEffect(() => {
    if (!packageId) return;
    // Nothing to seed a CTA that never renders, and the cloud-install routes
    // are absent on this runtime too -- the probe would be one more guaranteed
    // 404 in the operator's network log.
    if (!marketplaceEnabled) return;
    // The same argument one step further (objectui#5583): this viewer is
    // refused before any CTA renders, so seeding one is work fired on behalf of
    // a page we have already decided not to draw.
    if (!isAdmin) return;
    // objectstack#39881 — read once the listing names its manifest id: an
    // unmanaged copy is recorded under it, and the route's id can be the
    // marketplace record id. objectstack#45302 — a package the catalog does
    // not list has no other id than the route's.
    if (!probeManifestId) return;
    const currentEnvId = getRuntimeConfig().defaultEnvironmentId ?? '';
    let cancelled = false;
    setCloudCopy(null);
    setHostedOpen(null);
    (async () => {
      const info = await getCloudInstallationInfo(packageId, currentEnvId, probeManifestId);
      if (cancelled) return;
      setCloudProbedFor(packageId);
      if (!info) return;
      if ('copy' in info) {
        setCloudCopy(info.copy);
        return;
      }
      setCloudInstall(info);
      setCloudInstalledVersion(info.version);
      setHostedOpen({ environmentId: currentEnvId, openAddresses: info.openAddresses });
    })();
    return () => { cancelled = true; };
  }, [packageId, marketplaceEnabled, isAdmin, probeManifestId]);

  // objectstack#43811 — an install answers before its environment serves the
  // new version, so its addresses can be unread then. Once the environment
  // serves it, they are read again, once, and the caution gives way to them.
  // A read that answers nothing then leaves them unread for good.
  const hostedUnreadEnv = hostedOpen?.openAddresses === null ? hostedOpen.environmentId : null;
  const hostedServed = deploy?.phase === 'served' || served.state?.phase === 'live';
  useEffect(() => {
    if (!packageId || hostedUnreadEnv === null || !hostedServed) return;
    let cancelled = false;
    void getCloudInstallationInfo(packageId, hostedUnreadEnv).then((info) => {
      if (!cancelled) setHostedOpen({ environmentId: hostedUnreadEnv, openAddresses: info ? info.openAddresses : null, readOnceServed: true });
    });
    return () => { cancelled = true; };
  }, [packageId, hostedUnreadEnv, hostedServed]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!packageId) return;
      // No marketplace on this runtime -> no request. Fetching anyway and
      // discarding the result would still put a 404/403 on the server and can
      // race the destructive card onto the screen before the disabled state
      // settles (`2573ff434`).
      if (!marketplaceEnabled) return;
      // Nor on behalf of a viewer this page refuses (objectui#5583).
      // Authorization is not a function of whether the fetch succeeded, so it
      // is settled before the request rather than after it.
      if (!isAdmin) return;
      setLoading(true);
      setError(null);
      setUnlisted(false);
      try {
        const resp = await getMarketplacePackage(packageId);
        if (!cancelled) setData(resp);
      } catch (e: any) {
        if (!cancelled) {
          setData(null);
          setUnlisted(e?.status === 404);
          setError(e?.message ?? String(e));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [packageId, marketplaceEnabled, isAdmin]);

  const openInstall = async (update: DialogUpdate = null) => {
    setDialogUpdate(update);
    setInstallOpen(true);
    setInstallResult(null);
    setHostedAccess(null);
    // objectstack#41380 — a reopened dialog is a new install: the last one's
    // served reading named its environment, not the one about to be picked.
    served.reset();
    setEnvsError(null);

    // When the runtime tells us which env we're on (tenant subdomain
    // like demo.objectos.app), skip the picker entirely — the operator's
    // domain already identifies the target. Just open the dialog with
    // the env pre-selected so the sample-data checkbox + Install button
    // remain in place.
    const currentEnvId = getRuntimeConfig().defaultEnvironmentId;
    if (currentEnvId) {
      setEnvsLoading(false);
      setSelectedEnv(currentEnvId);
      setEnvs([]);
      return;
    }

    setEnvsLoading(true);
    try {
      const [list, adminOrgIds] = await Promise.all([
        listCloudEnvironments(),
        listInstallableOrgIds(),
      ]);
      // Only envs in orgs where the caller is owner/admin are installable.
      // Backend enforces the same gate; mirroring it here avoids confusing
      // 403s and lets us show a helpful empty-state message.
      const installable = list.filter((env) => {
        const orgId = env.organization_id;
        return orgId ? adminOrgIds.has(String(orgId)) : false;
      });
      setEnvs(installable);
      // Annotate each installable env with its current install state (best
      // effort, parallel; a failed lookup just omits the annotation).
      setEnvInstallMap({});
      const pkgId = packageId;
      if (pkgId) void Promise.all(
        installable.map(async (env) => {
          try {
            const info = await getCloudInstallationInfo(pkgId, env.id);
            return info ? ([env.id, info.version] as const) : null;
          } catch {
            return null;
          }
        }),
      ).then((pairs) => {
        const map: Record<string, string> = {};
        for (const pair of pairs) if (pair) map[pair[0]] = pair[1];
        setEnvInstallMap(map);
      });
      if (list.length > 0 && installable.length === 0) {
        setEnvsError(t('marketplace.install.noPermission'));
      } else if (installable.length === 1) {
        setSelectedEnv(installable[0].id);
      }
    } catch (e: any) {
      const status = e?.status;
      if (status === 401 || status === 403) {
        setEnvsError(t('marketplace.install.signInFirst'));
      } else {
        setEnvsError(e?.message ?? String(e));
      }
    } finally {
      setEnvsLoading(false);
    }
  };

  /**
   * objectui#12087 — wait until this environment serves the installed
   * package's app, and only then refresh and persist the metadata cache.
   *
   * The cache persists every `app` list it fetches (the tab's sessionStorage
   * seed) and keeps it in memory with no re-read of its own, so a refresh that
   * lands while the runtime still serves the pre-install kernel fixes the
   * pre-install list in place: the install "succeeded" and the app never
   * appeared. The wait reads `GET /meta/app` past the cache instead, and the
   * refresh, the seed drop and the bus pulse all wait for it. On expiry nothing
   * is refreshed, and the page says the app has not appeared rather than that
   * the install succeeded.
   *
   * objectui#12098 — on an upgrade the stale kernel still serves the OLD
   * version's app under the same `_packageId`, so the wait also names the
   * version the install answered with (see `waitForServedApp`).
   *
   * objectui#12146 — `updatedTo` is the version an UPDATE moved to, `null` for
   * an install: the result then says "Updated to vX" rather than the install's
   * "deployed" sentence.
   */
  const awaitServedInstall = async (manifestId: string, version: string | undefined, updatedTo: string | null) => {
    setDeploy({ phase: 'waiting', manifestId, version, updatedTo });
    const wait = await waitForServedApp({
      manifestId,
      version,
      // The SDK's declared list answer (`GetMetaItemsResponse`: `{ type,
      // items }`). Not `MetadataProvider`'s `extractItems`: a value import of
      // that module from this lazy page made rolldown park the provider in
      // this page's chunk, which pulled the page into the eager closure.
      readApps: async () => {
        if (!adapter) throw new Error('No data adapter to read the app list through');
        return (await adapter.getClient().meta.getItems('app')).items;
      },
    });
    if (!wait.served) {
      setDeploy({ phase: 'timeout', manifestId, version, updatedTo });
      return;
    }
    // Invalidate the metadata cache so the newly-installed app's
    // objects/views/menus are fetched fresh on next access, not only the
    // `app` list: otherwise a menu entry of the new app fails with "metadata
    // not found" against objects/views cached from before the install.
    try {
      // Drop the persisted seed too — refresh() overwrites it when the new
      // list comes back, but clearing first protects against a partial
      // failure leaving the pre-install list for the next reload.
      if (typeof sessionStorage !== 'undefined') {
        for (const key of Object.keys(sessionStorage)) {
          if (key.startsWith('objectui:metadata:')) {
            sessionStorage.removeItem(key);
          }
        }
      }
      await refreshMetadata();
    } catch {
      // Non-fatal: the app is served; worst case the user navigates away and
      // back to pick up the new metadata.
    }
    emitMetadataRefresh();
    setDeploy({ phase: 'served', manifestId, version, updatedTo, app: filterActiveApps(wait.apps)[0] ?? null });
  };

  const doInstall = async () => {
    if (!packageId || !selectedEnv) return;
    // ADR-0131 D6 — an install, never an update of the managed copy this
    // environment holds, sends the mode the package page resolved.
    const installMode = dialogUpdate ? undefined : hostedInstallMode;
    const askedNamespace = installMode === 'unmanaged' ? targetNamespace.trim() : '';
    setInstalling(true);
    setInstallStartedAt(Date.now());
    setInstallResult(null);
    setNamespaceError(null);
    schemaUpgrade.clearRefusal();
    try {
      // objectui#12146 — an update never asks for sample data: the update
      // dialog draws no "Include sample data" control, so it sends what an
      // unticked one sends. Adding sample data to an installed copy stays the
      // job of the page's own "Add sample data" action.
      const installResp = await installPackage({
        packageId,
        environmentId: selectedEnv,
        seedSampleData: dialogUpdate ? false : seedSampleData,
        version: prereleaseOffer?.version,
        ...(installMode ? { installMode } : {}),
        ...(askedNamespace ? { targetNamespace: askedNamespace } : {}),
        // Confirms exactly the findings the dialog shows; nothing to confirm sends no key.
        ...(schemaUpgradePlan.status === 'confirm' ? { confirmSchemaUpgrade: schemaUpgradePlan.findingSet } : {}),
        ...(accessStop ? { confirmAccessUpgrade: accessStop.refusal.findingSet } : {}),
      });
      setHostedAccess(null);
      const name = data?.package ? localizePackage(data.package as any, language).displayName : packageId;
      // An unmanaged copy (ADR-0131 D6) is the environment's own base, not a
      // package installation: the Installed state does not flip, and no app is
      // waited for under the package's id.
      if (installResp?.installMode === 'unmanaged') {
        try {
          await refreshMetadata('app');
        } catch {
          // Non-fatal: the copy is written; the app list refreshes on next navigation.
        }
        // objectstack#39881 — the page now shows the copy it holds, with no second install offered.
        if (typeof installResp.targetPackageId === 'string' && installResp.targetPackageId) {
          setCloudCopy({
            packageId: installResp.targetPackageId,
            ...(installResp.version ? { version: String(installResp.version) } : {}),
          });
        }
        setInstallResult({
          ok: true,
          message: t('marketplace.install.unmanagedSuccess', { version: installResp.version, name, base: installResp.targetPackageId }),
        });
        emitMetadataRefresh();
        return;
      }
      // The version an update reports moving to: the install answer's own, else
      // the one the dialog named.
      const updatedTo = dialogUpdate ? (installResp?.installation?.version ?? dialogUpdate.to) : null;
      // Flip the primary CTA to "Installed" so the user sees the state
      // change without a page refresh. Response includes the install
      // row when the cloud handler echoes it; fall back to the package's
      // latest version when it doesn't.
      const installedVersion = installResp?.installation?.version
        ?? data?.package?.latest_version?.version
        ?? prereleaseOffer?.version
        ?? data?.versions?.[0]?.version
        ?? '';
      setCloudInstalledVersion(installedVersion || 'installed');
      // Refresh the installation handle so reseed/purge can target it
      // without the user having to reload the page.
      const envId = getRuntimeConfig().defaultEnvironmentId || selectedEnv;
      let info: CloudInstallationInfo | null = null;
      try {
        if (envId) {
          info = await getCloudInstallationInfo(packageId, envId);
          if (info) setCloudInstall(info);
        }
      } catch { /* non-fatal */ }
      // objectstack#43811 — the answer speaks for the version just installed:
      // its list marks what an update added, and its `null` is not settled by a
      // read made before the environment serves that version. An answer without
      // the key leaves it to the read.
      const told = installResp?.openAddresses;
      setHostedOpen({ environmentId: envId, openAddresses: told === undefined ? info?.openAddresses : told });
      if (installMode === 'unmanaged') {
        // Asked for a copy, answered without one: an environment that forwards
        // no mode installed the package MANAGED. Said out loud, since the
        // opposite of what was asked happened.
        setInstallResult({ ok: false, message: t('marketplace.install.unmanagedIgnored', { name }), landed: true });
      } else if (installLandsInThisEnvironment(selectedEnv) && data) {
        // objectui#12087 — the runtime answers this install while it still
        // serves the PRE-install kernel, so nothing is refreshed yet: the wait
        // below refreshes once the package's app is served. Not awaited, and
        // not cancelled on unmount: an operator who leaves this page while the
        // app deploys still gets the refreshed cache when it lands. The version
        // is the answer's own (objectui#12098), never the catalog's latest: an
        // answer that names none waits on the id alone, as before.
        void awaitServedInstall(data.package.manifest_id, installResp?.installation?.version, updatedTo);
      } else {
        // Another environment: nothing this console renders changed, so there
        // is nothing here to refresh. objectstack#41380 — the page waits for
        // that environment's `served` reading instead; an answer that carries
        // none says what the install answer said.
        const answered = {
          ok: true,
          message: updatedTo
            ? t('marketplace.update.success', { version: updatedTo })
            : t('marketplace.install.success'),
          landed: true,
        };
        const client = adapter?.getClient();
        const manifestId = data?.package?.manifest_id;
        if (client && manifestId) {
          const environmentId = selectedEnv;
          void served
            .start(() => readServedInstallation(client, environmentId, manifestId), updatedTo)
            .then((readable) => { if (!readable) setInstallResult(answered); });
        } else {
          setInstallResult(answered);
        }
      }
    } catch (e: any) {
      // A refusal of the typed namespace is drawn beside the field, and the
      // dialog stays open for another name. A second copy of the same package
      // (`details.targetPackageId`) is not one: no namespace clears it.
      const nsRefusal = askedNamespace ? readTargetNamespaceRefusal(e) : null;
      if (nsRefusal) {
        setNamespaceError(nsRefusal.kind === 'taken'
          ? t('marketplace.install.targetNamespace.taken', { namespace: nsRefusal.namespace })
          : nsRefusal.message);
      } else if (errorCodeIs(e, SCHEMA_UPGRADE_CONFIRMATION_REQUIRED)) {
        // The findings shown were stale, or never read: take the refusal's own
        // findings and token when it carries them, else read the plan again.
        // The panel says what the refusal asks for in the console's words, not
        // the envelope's (which names a request field nobody here can send).
        schemaUpgrade.refuse(schemaUpgradeRefusalOf(e));
        setHostedAccess(accessStop ? { ...accessStop, answered: true } : null);
      } else if (errorCodeIs(e, ACCESS_UPGRADE_CONFIRMATION_REQUIRED)) {
        // Its findings, or fresh ones when a token no longer matches; a refusal
        // that lists none is said in the console's words, as above.
        const refusal = installConfirmRefusalOf(e)?.refusal;
        if (refusal?.family === 'accessUpgrade') {
          setHostedAccess({ packageId, environmentId: selectedEnv, refusal, answered: false });
        } else {
          setHostedAccess(null);
          setInstallResult({ ok: false, message: t(installConfirmUnreadableKey('accessUpgrade', 'controlPlane')) });
        }
      } else {
        setInstallResult({ ok: false, message: '', refusal: installRefusal(e) });
      }
    } finally {
      setInstalling(false);
      setInstallStartedAt(null);
    }
  };

  /**
   * The local Install button: opens the confirm that says what the install
   * adds (objectstack#30325). Its Install is the one click that installs, so
   * the install itself is unchanged and stays one click away.
   */
  const doInstallLocal = () => {
    if (!packageId) return;
    if (offeredInstallModes && !requestedInstallMode) return;
    setLocalConfirm(null);
    setConfirmLocalOpen(true);
  };

  /**
   * Install this package into the LOCAL runtime kernel (not a cloud env).
   * Single-target operation — no environment picker. Same-origin POST so
   * cloud session is not required. The local AuthPlugin session is what
   * the backend validates.
   */
  const runInstallLocal = async () => {
    if (!packageId) return;
    // ADR-0131 D6 — the mode is sent only when the manifest declares
    // `installModes`: its one mode, or the operator's pick among several.
    // Declaring none sends none, and the door's own default stands.
    const installMode = requestedInstallMode;
    if (offeredInstallModes && !installMode) return;
    // Read before the install answers: an install over an existing one loads
    // the package's sample data again, and its note says so.
    const reinstall = !!localInstall;
    // objectstack#39149, objectstack#39183 — confirms exactly the findings the
    // runtime's refusals listed, every one confirmed so far; nothing to
    // confirm sends no key.
    const confirmations: InstallConfirmations = localPending ? confirmationsWith(localPending.sent, localPending.pending) : {};
    const progressId = newInstallProgressId();
    setInstallingLocal(true);
    setInstallStartedAt(Date.now());
    setInstallProgressId(progressId);
    setLocalResult(null);
    try {
      const result = await installLocal({
        packageId,
        ...(offeredVersionId ? { versionId: offeredVersionId } : {}),
        progressId,
        ...(installMode ? { installMode } : {}),
        ...confirmations,
        // objectstack#39798 — a first install asks before loading beside an
        // earlier install's sample rows; a copy loads none, so it never asks.
        ...(!reinstall && installMode !== 'unmanaged' ? { earlierSampleData: 'ask' as const } : {}),
      });
      setLocalConfirm(null);
      const name = data?.package ? localizePackage(data.package as any, language).displayName : result.manifestId;
      // objectstack#30326 — every success answer can say the package was
      // admitted with its protocol range unchecked; each note below carries it.
      const protocolNote = protocolCheckSkippedText(result, name) ?? undefined;
      const withProtocolNote = protocolNote ? { protocolNote } : {};
      const missingCapabilities = missingCapabilitiesOf(result);
      const withMissing = missingCapabilities ? { missingCapabilities } : {};
      // objectstack#30323 — the answer's own count of the sample records the
      // install left in place. Remembered for this session: the clear confirm
      // reads it back, and the banner that follows the installer to the app is
      // raised from it. An unmanaged copy loads none (`seeded.mode: skipped`).
      // The note itself says what the run did, its failures included.
      const loaded = sampleRecordsLoaded(result);
      const outcome = sampleDataOutcome(result);
      const earlier = result.seeded?.earlierSampleData;
      if (earlier && (earlier.count > 0 || earlier.kept)) {
        setEarlierPrompt({ manifestId: result.manifestId, name, earlier });
      }
      // Drawn with every answer of a managed install, one loading at the next restart included.
      const closed = closedSetsOf(result);
      const withClosedSets = closed.length > 0 ? { closedSets: closed } : {};
      const withSampleData = outcome !== null ? { sampleData: { count: loaded, reinstall, outcome } } : {};
      if (loaded !== null) {
        rememberSampleData({ manifestId: result.manifestId, name, count: loaded, path: `${basePath}/system/marketplace/${packageId}` });
      }
      // An unmanaged copy (ADR-0131 D6): the package's metadata is this
      // runtime's own from now on, in the base the answer names; the answer
      // lists every protection lock the copy dropped, with the package's reason.
      if (result.installMode === 'unmanaged') {
        try {
          await refreshMetadata('app');
        } catch {
          // Non-fatal: the copy is written; the app list refreshes on next navigation.
        }
        setLocalResult({
          ok: true,
          message: t('marketplace.install.unmanagedSuccess', { version: result.version, name, base: result.targetPackageId }),
          unmanaged: { strippedLocks: result.strippedLocks },
          advisories: result.advisories,
          ...withProtocolNote,
          ...withMissing,
        });
        emitMetadataRefresh();
        return;
      }
      // Asked for a copy, answered without one: a runtime that predates the
      // install mode reads no `installMode` and installed the package MANAGED.
      // Said out loud, since the opposite of what was asked happened.
      const ignoredCopy = installMode === 'unmanaged';
      // objectui#12098 — `hotLoaded` says whether the running kernel registered
      // the package (objectstack#22695). `false` is the runtime's lenient path:
      // installed and in its ledger, loaded at its next restart. Nothing of it
      // is served until then, so the app list is not refreshed as if it were,
      // and the page says when the app will appear.
      if (!result.hotLoaded) {
        setLocalResult(ignoredCopy
          ? { ok: false, message: t('marketplace.install.unmanagedIgnored', { name }), ...withProtocolNote, ...withMissing, ...withClosedSets, ...withSampleData }
          : { ok: true, message: t('marketplace.install.localLoadsAtRestart', { version: result.version, name }), ...withProtocolNote, ...withMissing, ...withClosedSets, ...withSampleData });
        return;
      }
      try {
        await refreshMetadata('app');
      } catch {
        // Non-fatal: the install succeeded; the app list will refresh on next navigation.
      }
      setLocalResult(ignoredCopy
        ? { ok: false, message: t('marketplace.install.unmanagedIgnored', { name }), openAddresses: result.openAddresses, advisories: result.advisories, ...withProtocolNote, ...withMissing, ...withClosedSets, ...withSampleData }
        : {
            ok: true,
            message: t('marketplace.install.localSuccess', { version: result.version, name }),
            credentials: { packageId: result.manifestId, note: result.credentialNote },
            openAddresses: result.openAddresses,
            advisories: result.advisories,
            ...withProtocolNote,
            ...withMissing,
            ...withClosedSets,
            ...withSampleData,
          });
      emitMetadataRefresh();
    } catch (e: any) {
      const stopped = installConfirmRefusalOf(e);
      if (stopped) {
        // objectstack#39149, objectstack#39183 — the runtime stopped the
        // install for a confirmation: its findings are shown in the confirm,
        // opened again, and its button sends what confirms them beside what
        // this request already confirmed. A refusal that lists none is said in
        // the console's words, never as the envelope's (which names a request
        // field nobody here can send).
        if (stopped.refusal) {
          setLocalConfirm({ packageId, pending: stopped.refusal, sent: confirmations });
          setConfirmLocalOpen(true);
        } else {
          setLocalConfirm(null);
          setLocalResult({ ok: false, message: t(installConfirmUnreadableKey(stopped.family)) });
        }
      } else {
        setLocalResult({ ok: false, message: '', refusal: installRefusal(e, { installedHere: !!localInstall }) });
      }
    } finally {
      setInstallingLocal(false);
      setInstallStartedAt(null);
      setInstallProgressId(null);
    }
  };

  /**
   * Uninstall this package's cached manifest from the local runtime.
   * NB: kernel API is additive only — the app remains live in the
   * running kernel until the runtime restarts. We surface that
   * caveat in the success message.
   *
   * Except for a package this runtime did not load (the listing's `notLoaded`
   * marker): nothing of it is in the running kernel, so its confirm and its
   * result drop that caveat, which would contradict the header's own
   * "Not loaded" — the texts Installed Apps uses for the same entry
   * (objectui#11760, objectui#11645).
   */
  const doUninstallLocal = async () => {
    if (!localInstall) return;
    // objectstack#39802 — the confirm names the app, the id only without a name.
    const name = suggestedPackageName(localInstall.manifestId);
    const question = localInstall.notLoaded
      ? t('marketplace.uninstall.confirmNotLoaded', { name, version: localInstall.version })
      : t('marketplace.uninstall.confirm', { name, version: localInstall.version });
    if (!confirm(question)) {
      return;
    }
    setInstallingLocal(true);
    setLocalResult(null);
    try {
      await uninstallLocal(localInstall.manifestId);
      // The clear asks the install for its rows, and there is no install any more:
      // no banner offers it (objectstack#45302).
      forgetSampleData(localInstall.manifestId);
      try {
        await refreshMetadata('app');
      } catch {
        // Non-fatal.
      }
      setLocalResult({
        ok: true,
        message: localInstall.notLoaded
          ? t('marketplace.uninstall.successNotLoaded', { manifestId: localInstall.manifestId })
          : t('marketplace.uninstall.successInDetail', { manifestId: localInstall.manifestId }),
      });
    } catch (e: any) {
      setLocalResult({ ok: false, message: e?.message ?? String(e) });
    } finally {
      setInstallingLocal(false);
    }
  };

  /**
   * Re-seed sample data into the cloud environment for this install.
   * Used when the user forgot to tick "Include sample data" during the
   * original install. SeedLoaderService upserts by id, so calling this
   * multiple times is safe.
   */
  const doReseedSampleData = async () => {
    if (!cloudInstall) return;
    setSampleDataBusy('reseed');
    setSampleDataMsg(null);
    try {
      const r = await reseedSampleData(cloudInstall.installationId);
      if (r.ok) {
        setCloudInstall({ ...cloudInstall, withSampleData: true });
        setSampleDataMsg({
          ok: true,
          text: t('marketplace.detail.reseedQueued'),
        });
      } else if (errorCodeIs(r, 'ENVIRONMENT_KERNEL_UNAVAILABLE')) {
        setCloudSampleDataRefused(true);
        setSampleDataMsg({ ok: false, text: t('marketplace.detail.sampleDataKernelUnavailable') });
      } else {
        setSampleDataMsg({ ok: false, text: r.error || 'Re-seed failed' });
      }
    } finally {
      setSampleDataBusy(null);
    }
  };

  /**
   * Delete the sample data this package seeded. Use before going live
   * with a clean production environment. The control plane deletes the records
   * the package's seed datasets declare, except the ones that records people
   * added depend on: those stay with the added records, and the answer counts
   * them in `kept`. While any stay, the install still has sample data, so the
   * purge stays on offer.
   */
  const doPurgeSampleData = async () => {
    if (!cloudInstall) return;
    setSampleDataBusy('purge');
    setSampleDataMsg(null);
    try {
      const r = await purgeSampleData(cloudInstall.installationId);
      if (r.ok) {
        setCloudInstall({ ...cloudInstall, withSampleData: r.kept !== undefined });
        setSampleDataMsg(purgeResultNote(t, r));
      } else if (errorCodeIs(r, 'ENVIRONMENT_KERNEL_UNAVAILABLE')) {
        setCloudSampleDataRefused(true);
        setSampleDataMsg({ ok: false, text: t('marketplace.detail.sampleDataKernelUnavailable') });
      } else {
        setSampleDataMsg({ ok: false, text: r.error || 'Purge failed' });
      }
    } finally {
      setSampleDataBusy(null);
    }
  };

  const doReseedLocalSampleData = async () => {
    if (!localInstall) return;
    setSampleDataBusy('reseed');
    setSampleDataMsg(null);
    try {
      const r = await reseedLocalSampleData(localInstall.manifestId);
      setLocalInstalls((prev) => prev.map((i) => {
        if (i.manifestId !== localInstall.manifestId) return i;
        const { sampleDataNotLoaded: _loaded, ...rest } = i;
        return { ...rest, withSampleData: true };
      }));
      const inserted = r.inserted ?? 0;
      const updated = r.updated ?? 0;
      const errored = r.errors ?? 0;
      // objectstack#30323 — what the reseed left in place, for the clear
      // confirm and the banner, as an install's count is.
      const reseeded = sampleRecordsLoaded({ seeded: { mode: 'inline', inserted, updated, skipped: r.skipped } });
      if (reseeded !== null) {
        const name = suggestedPackageName(localInstall.manifestId);
        rememberSampleData({ manifestId: localInstall.manifestId, name, count: reseeded, path: `${basePath}/system/marketplace/${packageId}` });
      }
      const base = t('marketplace.detail.reseedLocalSuccess', { inserted, updated });
      // A reseed can land some rows and fail others (the server only hard-fails
      // when ZERO rows write). Don't hide the partial failures behind a green
      // success toast — flag them so the user knows the data is incomplete.
      setSampleDataMsg(errored > 0
        ? { ok: false, text: `${base} ${t('marketplace.detail.reseedPartialErrors', { count: errored })}` }
        : { ok: true, text: base });
    } catch (err: any) {
      setSampleDataMsg({ ok: false, text: err?.message || 'Re-seed failed' });
    } finally {
      setSampleDataBusy(null);
    }
  };

  /**
   * objectstack#39798 — what the installer chose about an earlier install's
   * sample rows: keep them and load (the reseed door), delete them and load
   * (the purge door, then the reseed door), or no sample data. The dialog
   * names the count the delete removes; nothing runs before a button is pressed.
   */
  const chooseEarlierSampleData = async (choice: EarlierSampleDataChoice) => {
    const prompt = earlierPrompt;
    if (!prompt || choice === 'none') {
      setEarlierPrompt(null);
      return;
    }
    setEarlierBusy(choice);
    setSampleDataMsg(null);
    try {
      const texts: string[] = [];
      let notPurged = 0;
      if (choice === 'clear') {
        const purged = await purgeLocalSampleData(prompt.manifestId);
        forgetSampleData(prompt.manifestId);
        notPurged = purged.errors ?? 0;
        texts.push(t('marketplace.detail.purgeSuccess', { count: purged.deleted ?? 0 }));
        if (notPurged > 0) texts.push(t('marketplace.detail.purgeErrors', { count: notPurged }));
        texts.push(...keptSampleTexts(t, purged.kept));
      }
      const r = await reseedLocalSampleData(prompt.manifestId);
      setLocalInstalls((prev) => prev.map((i) => {
        if (i.manifestId !== prompt.manifestId) return i;
        const { sampleDataNotLoaded: _loaded, ...rest } = i;
        return { ...rest, withSampleData: true };
      }));
      const errored = r.errors ?? 0;
      texts.push(t('marketplace.detail.reseedLocalSuccess', { inserted: r.inserted ?? 0, updated: r.updated ?? 0 }));
      if (errored > 0) texts.push(t('marketplace.detail.reseedPartialErrors', { count: errored }));
      setSampleDataMsg({ ok: errored === 0 && notPurged === 0, text: texts.join(' ') });
    } catch (err: any) {
      setSampleDataMsg({ ok: false, text: err?.message || 'Sample data load failed' });
    } finally {
      setEarlierBusy(null);
      setEarlierPrompt(null);
    }
  };

  const doPurgeHostedSampleData = async () => {
    setSampleDataBusy('purge');
    setSampleDataMsg(null);
    setSampleDataMsg(await hostedSamples.purge(t));
    setSampleDataBusy(null);
  };

  const doPurgeLocalSampleData = async () => {
    if (!localInstall) return;
    setSampleDataBusy('purge');
    setSampleDataMsg(null);
    try {
      const r = await purgeLocalSampleData(localInstall.manifestId);
      setLocalInstalls((prev) => prev.map((i) =>
        i.manifestId === localInstall.manifestId ? { ...i, withSampleData: r.kept !== undefined || (r.errors ?? 0) > 0 } : i,
      ));
      // objectstack#30323 — cleared: the install note drops its clear, and the
      // session record and its banner go.
      forgetSampleData(localInstall.manifestId);
      setLocalResult((prev) => (prev?.sampleData ? { ...prev, sampleData: undefined } : prev));
      setSampleDataMsg(purgeResultNote(t, r));
    } catch (err: any) {
      setSampleDataMsg({ ok: false, text: err?.message || 'Purge failed' });
    } finally {
      setSampleDataBusy(null);
    }
  };

  // `features.installLocal` is the server's own answer to "is the install-local
  // surface mounted here" -- the same read the effect above gates on, never a
  // guess from the package's fields.
  const supportsLocal = getRuntimeConfig().features.installLocal;
  // Which local install, if any, this page is about. The catalog row names it,
  // by manifest id. Without one (no marketplace here, or a catalog that did not
  // answer with this package, objectstack#45302) the route's id is the one
  // Installed Apps built this link from (`entry.packageId`), so it is matched
  // on that same field. Declared ahead of
  // every early return: the local sample-data handlers above close over it.
  const localInstall = (data
    ? localInstalls.find((i) => i.manifestId === data.package.manifest_id)
    : loading ? undefined : localInstalls.find((i) => i.packageId === packageId)) ?? null;
  // objectstack#48217 — the sample data of an app on a hosted environment,
  // which installs through the control plane only and so has no local install.
  // A copy is its own app, under its base's id.
  const hostedAppId = supportsLocal || localInstall || !isAdmin || !getCloudBase()
    ? null
    : cloudInstall
      ? data?.package.manifest_id ?? packageId ?? null
      : cloudCopy?.packageId ?? null;
  const hostedSamples = useHostedSampleData(hostedAppId, hostedServed);
  const latestVersion = data ? data.package.latest_version?.version ?? prereleaseOffer?.version ?? data.versions[0]?.version ?? null : null;
  // objectstack#39472 — a loaded local install at the latest version (or one
  // of higher precedence) has nothing to install: the page says so as a
  // status, and Reinstall moves into the local menu. A not-loaded install and
  // a version that does not compare keep Reinstall as the page's button (the
  // repair); an older loaded one gets the update (`localUpdate` below).
  const localUpToDate = !!localInstall && !localInstall.notLoaded && !!latestVersion
    && (compareVersionPrecedence(localInstall.version, latestVersion) ?? -1) >= 0;
  // objectstack#47392 — the version the page offers, where this system answers
  // that it cannot run it: marked beside the version, said under the header,
  // and its Install held. Not asked for a version already running here.
  const unfitVersion = useInstallCheck({
    packageId,
    version: latestVersion,
    versionId: offeredVersionId,
    active: supportsLocal && isAdmin && localRead !== null && !localUpToDate,
    installedHere: !!localInstall,
  });
  // objectstack#45302 — where the catalog names no such package, the runtime
  // that loaded it does: its name, its description and whether it is enabled.
  const runningId = data || loading
    ? null
    : localInstall
      ? (localInstall.notLoaded ? null : localInstall.manifestId)
      : cloudInstall ? packageId ?? null : null;
  useEffect(() => {
    if (!runningId) return;
    let cancelled = false;
    void getRunningPackage(runningId).then((row) => { if (!cancelled) setRunning({ id: runningId, row }); });
    return () => { cancelled = true; };
  }, [runningId]);
  const runningHere = running && running.id === runningId ? running.row : null;
  // The header waits for that answer, so it never shows the id and then the name.
  const namingHere = !!runningId && running?.id !== runningId;
  const runningName = runningHere ? packageName(runningHere) : null;
  // objectstack#39681 — what the open confirm asks the runtime: the language
  // the sample records load in, and (on a reinstall) the suggested grants
  // already accepted, which are not offered again.
  const confirmReadings = useInstallConfirmReadings(
    confirmLocalOpen,
    previewRead && previewRead.packageId === packageId ? previewRead.preview : null,
    localInstall?.manifestId ?? null,
  );

  // ADR-0090 D5 — an installed package's suggested audience bindings, on every
  // visit and not only in an install's own result: a package installed earlier,
  // or from the cloud console, has no install result here, and this page is
  // where its pending suggestion is accepted. "Installed here" is a local
  // install this runtime loaded, or a cloud install into the environment this
  // console renders (`cloudInstall` is read for that environment only). The
  // panel reads the list itself and renders nothing when the package has no
  // suggestion or the caller lacks `manage_metadata` (the list answers 403).
  // Not drawn while the install dialog is open, or while a local install's
  // result banner carries its own panel: one panel per package on screen.
  // Mounted again when either closes, so it reads what the install left.
  // The package as the Grant question names it: the listing's localized name
  // when the listing is this package, else its manifest id.
  const suggestedPackageName = (manifestId: string) =>
    (data?.package && data.package.manifest_id === manifestId
      ? localizePackage(data.package as any, language).displayName
      : runningHere?.id === manifestId ? runningName : '') || manifestId;
  const installedSuggestions = (manifestId: string | null, resultCarriesPanel: boolean) =>
    manifestId
    && ((localInstall !== null && !localInstall.notLoaded) || cloudInstall !== null)
    && !installOpen
    && !resultCarriesPanel ? (
      <PackageSuggestedBindings packageId={manifestId} packageName={suggestedPackageName(manifestId)} />
    ) : null;

  // objectstack#30616 — the runtime's count of the sample rows a purge of this
  // install would delete now, read on every visit and again each time the
  // listing is read (after an install, a reseed or a clear, which hand the
  // page a new entry). It goes into the session record the confirm and the
  // banner read: above zero it is the count they draw, zero drops the record
  // and its banner. An answer of this session's own that lands while the read
  // is in flight is fresher and stays (`noteServedSampleCount`). A failed read
  // changes nothing: the record keeps what this session knows, if anything.
  useEffect(() => {
    if (!localInstall || localInstall.notLoaded || namingHere) return;
    const manifestId = localInstall.manifestId;
    const generation = sampleDataGeneration(manifestId);
    let cancelled = false;
    (async () => {
      const served = await countLocalSampleData(manifestId);
      if (cancelled || !served) return;
      const name = data?.package ? localizePackage(data.package as any, language).displayName : runningName ?? manifestId;
      setKeptSamples(served.kept ? { manifestId, ...served.kept } : null);
      noteServedSampleCount({ manifestId, name, count: served.count, path: `${basePath}/system/marketplace/${packageId}` }, generation);
      setSampleCountReads((n) => n + 1);
    })();
    return () => { cancelled = true; };
  }, [localInstall, data, language, basePath, packageId, namingHere, runningName]);

  // objectstack#30323 — the console's confirm for a local purge, with the
  // count this session knows the install's purge would delete, when it knows one.
  const openLocalPurgeConfirm = () => {
    if (!localInstall) return;
    setPurgeConfirm({ target: 'local' });
  };
  const localSampleCount = localInstall ? sampleDataNotice(localInstall.manifestId)?.count ?? null : null;

  // The local-install menu and the two status banners, drawn by both the
  // catalog view and the marketplace-off local view below (objectui#11627).
  //
  // objectui#11760 — a local install this runtime refused to load at startup
  // (the listing's `notLoaded` marker) is still installed but none of it runs,
  // so it is not drawn as "Installed": it gets the installed version and the
  // destructive "Not loaded" badge Installed Apps draws for the same entry, and
  // the reason beneath the badges (objectui#11645). A loaded entry is untouched.
  const localInstalledBadge = localInstall && (localInstall.notLoaded ? (
    <>
      <Badge variant="outline">{t('marketplace.versionBadge', { version: localInstall.version })}</Badge>
      <Badge variant="destructive">{t('marketplace.notLoaded.badge')}</Badge>
    </>
  ) : (
    <Badge variant="default" className="bg-green-600 hover:bg-green-600 gap-1">
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      {t('marketplace.detail.installedV', { version: localInstall.version })}
    </Badge>
  ));
  // The reason in plain words, through Installed Apps' one reader of the
  // marker: the protocol range, or the code with the engine's sentence.
  const localNotLoadedReason = localInstall?.notLoaded && (
    <p className="text-xs text-destructive mt-2 flex items-start gap-1.5">
      <AlertCircle className="h-3.5 w-3.5 mt-px shrink-0" aria-hidden="true" />
      <MarketplaceNotLoadedReason marker={localInstall.notLoaded} />
    </p>
  );
  // `leading`: an item drawn first, the catalog view's Reinstall of a current
  // version (objectstack#39472); the marketplace-off view passes none.
  const localMenuWith = (leading: ReactNode = null) => localInstall && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="lg" className="px-2.5" aria-label={t('marketplace.detail.moreOptions')}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {leading}
        {/* objectui#11645 — re-seed and purge write and read the package's own
            objects, which a package this runtime refused to load at startup
            (`notLoaded`) never registered, so neither is offered for it. The
            listing omits `withSampleData` for such an entry, and its absence
            used to read as "Add sample data". Uninstall stays: it is how the
            operator removes the refused entry. */}
        {!localInstall.notLoaded && (
          <>
            <DropdownMenuItem onSelect={doReseedLocalSampleData} disabled={sampleDataBusy !== null}>
              {sampleDataBusy === 'reseed'
                ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" />
                : <Database className="h-4 w-4 me-2" aria-hidden="true" />}
              {localInstall.withSampleData
                ? t('marketplace.detail.reseedAgain')
                : t('marketplace.detail.addSampleData')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={openLocalPurgeConfirm}
              disabled={sampleDataBusy !== null || !localInstall.withSampleData}
              className="text-destructive focus:text-destructive"
            >
              {sampleDataBusy === 'purge'
                ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" />
                : <Trash2 className="h-4 w-4 me-2" aria-hidden="true" />}
              {t('marketplace.detail.purgeSampleData')}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuItem onSelect={doUninstallLocal} disabled={installingLocal} className="text-destructive focus:text-destructive">
          <Trash2 className="h-4 w-4 me-2" aria-hidden="true" />
          {t('marketplace.detail.uninstallFromRuntime')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const cloudInstalledBadge = !localInstall && cloudInstalledVersion && (
    <Badge variant="default" className="bg-green-600 hover:bg-green-600 gap-1">
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      {t('marketplace.detail.installedV', { version: cloudInstalledVersion })}
    </Badge>
  );
  // Reseed / purge still POST cross-origin to the control plane, which the
  // browser blocks on a tenant subdomain. Only offer them when the runtime IS
  // the cloud (same-origin). On tenants the install state is still detected —
  // the CTA flips to "Installed" — we just hide the sample-data actions until
  // they route through a same-origin proxy.
  const cloudMenu = !localInstall && cloudInstall && !getRuntimeConfig().cloudUrl && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="lg" className="px-2.5" aria-label={t('marketplace.detail.moreOptions')}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={doReseedSampleData} disabled={sampleDataBusy !== null || cloudSampleDataRefused}>
          {sampleDataBusy === 'reseed'
            ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" />
            : <Database className="h-4 w-4 me-2" aria-hidden="true" />}
          {cloudInstall.withSampleData
            ? t('marketplace.detail.reseedAgain')
            : t('marketplace.detail.addSampleData')}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => setPurgeConfirm({ target: 'cloud' })}
          disabled={sampleDataBusy !== null || cloudSampleDataRefused || !cloudInstall.withSampleData}
          className="text-destructive focus:text-destructive"
        >
          {sampleDataBusy === 'purge'
            ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" />
            : <Trash2 className="h-4 w-4 me-2" aria-hidden="true" />}
          {t('marketplace.detail.purgeSampleData')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  // objectstack#48217 — one entry, drawn only while the environment answers
  // that a purge has something to delete or to explain.
  const hostedMenu = hostedSamples.offer && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="lg" className="px-2.5" aria-label={t('marketplace.detail.moreOptions')}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem
          onSelect={() => setPurgeConfirm({ target: 'hosted' })}
          disabled={sampleDataBusy !== null}
          className="text-destructive focus:text-destructive"
        >
          {sampleDataBusy === 'purge'
            ? <Loader2 className="h-4 w-4 me-2 animate-spin" aria-hidden="true" />
            : <Trash2 className="h-4 w-4 me-2" aria-hidden="true" />}
          {t('marketplace.detail.purgeSampleData')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const sampleDataNote = sampleDataMsg && (
    <div
      role="status"
      className={`flex items-start gap-2 rounded-md border p-3 text-sm ${sampleDataMsg.ok ? 'border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400' : 'border-destructive/30 bg-destructive/5 text-destructive'}`}
    >
      {sampleDataMsg.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" /> : <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />}
      <div className="flex-1">{sampleDataMsg.text}</div>
      <button
        type="button"
        className="text-xs underline opacity-60 hover:opacity-100"
        onClick={() => setSampleDataMsg(null)}
      >
        {t('marketplace.action.dismiss')}
      </button>
    </div>
  );
  // objectstack#30323 — the purge confirm, in the console's own dialog. The
  // count line is drawn for a local purge whose count this session knows: the
  // runtime's (objectstack#30616) or, when that could not be read, the one the
  // install answered. A cloud purge draws none.
  // A hosted environment's purge (objectstack#48217) has the environment's own count.
  const purgeConfirmHosted = purgeConfirm?.target === 'hosted' ? hostedSamples.offer : null;
  const purgeConfirmCount = purgeConfirm?.target === 'local' ? localSampleCount : purgeConfirmHosted?.count || null;
  // objectstack#43160 — the runtime keeps a sample row a person's record
  // depends on and counts it here. The control plane's purge keeps such rows
  // too, but answers their count only after the purge, so a cloud purge is
  // confirmed in its own words, without a number.
  const purgeConfirmKept = purgeConfirm?.target === 'local' && keptSamples && keptSamples.manifestId === localInstall?.manifestId
    ? keptSamples
    : purgeConfirmHosted?.kept ?? null;
  const purgeConfirmLines = [
    purgeConfirmCount != null
      ? t('marketplace.detail.purgeConfirmAtMost', { count: purgeConfirmCount })
      : purgeConfirmKept != null && t('marketplace.detail.purgeConfirmNone'),
    ...keptSampleTexts(t, purgeConfirmKept),
    purgeConfirm?.target === 'cloud'
      ? t('marketplace.detail.purgeConfirmCloud')
      : purgeConfirm?.target === 'hosted'
        // With nothing to delete the button is off, so nothing is asked.
        ? (purgeConfirmHosted?.count ?? 0) > 0 && t('marketplace.detail.purgeConfirmHosted')
        : t('marketplace.detail.purgeConfirm'),
  ].filter((line): line is string => typeof line === 'string');
  // objectstack#39798 — sample data deliberately not loaded, with the one-click load.
  const notLoadedNotice = localInstall && !localInstall.notLoaded && !localInstall.withSampleData && localInstall.sampleDataNotLoaded && !earlierPrompt ? (
    <SampleDataNotLoadedNotice
      notLoaded={localInstall.sampleDataNotLoaded}
      busy={sampleDataBusy !== null}
      onLoad={() => { void doReseedLocalSampleData(); }}
    />
  ) : null;
  // objectstack#47767 — the app runs on a release it does not declare.
  const platformUnmetNotice = localInstall && !localInstall.notLoaded
    ? <PlatformUnmetNote platformUnmet={localInstall.platformUnmet} />
    : null;
  // objectstack#43415 — the addresses the installed app opens to callers who
  // are not signed in, from the installed-apps listing. The result of an
  // install just made says its own: a list, or that it could not be read, in
  // which case a list read since is still drawn.
  const openAddressesTold = localResult?.openAddresses;
  const openAddressesNow = localInstall && !localInstall.notLoaded
    && (openAddressesTold === undefined || (openAddressesTold === null && localInstall.openAddresses))
    ? <OpenAddressesNote source={localInstall} framed />
    : null;
  // objectstack#43811 — the same for an app the control plane installed, read
  // from its answers. Not beside the local arm's, which speaks for an app this
  // runtime installed itself.
  const hostedOpenAddresses = !localInstall && openAddressesTold === undefined
    ? <OpenAddressesNote source={hostedOpen} framed pending={!hostedOpen?.readOnceServed} />
    : null;
  const earlierSampleDataDialog = (
    <EarlierSampleDataPrompt
      open={earlierPrompt !== null}
      name={earlierPrompt?.name ?? ''}
      earlier={earlierPrompt?.earlier ?? null}
      busy={earlierBusy}
      onChoose={(choice) => { void chooseEarlierSampleData(choice); }}
    />
  );
  const purgeConfirmDialog = (
    <AlertDialog open={purgeConfirm !== null} onOpenChange={(open) => { if (!open) setPurgeConfirm(null); }}>
      <AlertDialogContent data-testid="purge-sample-data-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('marketplace.detail.purgeSampleData')}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line">
            {purgeConfirmLines.join('\n')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            data-testid="purge-sample-data-confirm"
            disabled={purgeConfirm?.target === 'hosted' && !purgeConfirmHosted?.count}
            onClick={() => {
              const target = purgeConfirm?.target;
              setPurgeConfirm(null);
              if (target === 'local') void doPurgeLocalSampleData();
              else if (target === 'cloud') void doPurgeSampleData();
              else if (target === 'hosted') void doPurgeHostedSampleData();
            }}
          >
            {t('marketplace.detail.purgeSampleData')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  // The banner that follows the installer to the app once they leave this
  // page, for the package this page is about (`SampleDataLeaveBanner`).
  const leaveBanner = hasNotificationProvider ? (
    <SampleDataLeaveBanner manifestId={data?.package?.manifest_id ?? localInstall?.manifestId ?? null} />
  ) : null;

  // objectui#12087 — the install-into-this-environment status, from the
  // install answering until its app is served (or the wait expires). Drawn in
  // the install dialog while it is open and on the page once it is closed, so
  // closing the dialog does not hide what is still happening.
  const deployApp = deploy?.phase === 'served' ? deploy.app : null;
  const checkServedAgain = () => {
    if (served.state) void served.start(served.state.read, served.state.updatedTo);
  };
  const deployNote = deploy && (
    <div
      role="status"
      data-testid="install-deploy-status"
      className={`flex items-start gap-2 rounded-md border p-3 text-sm ${
        deploy.phase === 'served'
          ? 'border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400'
          : deploy.phase === 'timeout'
            ? 'border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-400'
            : 'border-border bg-muted/40 text-foreground'
      }`}
    >
      {deploy.phase === 'waiting'
        ? <Loader2 className="h-4 w-4 mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
        : deploy.phase === 'served'
          ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          : <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />}
      <div className="flex-1 space-y-2">
        <div>
          {deploy.phase === 'waiting'
            ? t('marketplace.install.deploying')
            : deploy.phase === 'served'
              ? (deploy.updatedTo
                  ? t('marketplace.update.success', { version: deploy.updatedTo })
                  : t('marketplace.install.deployed'))
              : (deploy.updatedTo
                  ? t('marketplace.update.deployTimeout', { version: deploy.updatedTo })
                  : t('marketplace.install.deployTimeout'))}
        </div>
        {deployApp && appRouteSegment(deployApp) ? (
          <Button size="sm" onClick={() => navigate(`/apps/${appRouteSegment(deployApp)}`)}>
            {t('marketplace.install.openApp', {
              name: appLabel({
                ...deployApp,
                name: String(deployApp.name ?? appRouteSegment(deployApp)),
              }),
            })}
          </Button>
        ) : null}
        {deploy.phase === 'timeout' ? (
          <Button size="sm" variant="outline" onClick={() => void awaitServedInstall(deploy.manifestId, deploy.version, deploy.updatedTo)}>
            {t('marketplace.install.checkAgain')}
          </Button>
        ) : null}
      </div>
    </div>
  );

  // `suggestFor` is the manifest id whose suggested audience bindings a
  // successful local INSTALL surfaces (ADR-0090 D5), or `null` where no install
  // door is drawn and the only result this banner can carry is an uninstall's.
  const localResultNote = (suggestFor: string | null) => localResult && (
    <div
      role="status"
      className={`flex items-start gap-2 rounded-md border p-3 text-sm whitespace-pre-wrap ${localResult.ok ? 'border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400' : 'border-destructive/30 bg-destructive/5 text-destructive'}`}
    >
      {localResult.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" /> : <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />}
      <div className="min-w-0 flex-1">
        {localResult.refusal ? <InstallRefusalText refusal={localResult.refusal} /> : localResult.message}
        {localResult.protocolNote ? <ProtocolCheckSkippedNote text={localResult.protocolNote} /> : null}
        <MissingCapabilitiesNote missing={localResult.missingCapabilities} />
        <ClosedSetsNote sets={localResult.closedSets} />
        <FlowAddressesNote advisories={localResult.advisories} />
        <UniqueRulesNote advisories={localResult.advisories} remedy={localResult.unmanaged ? 'saveCopy' : 'reinstall'} />
        <OpenAddressesNote source={localResult} />
        {/* objectstack#30323 — what the install's sample-data run did, and
            the clear, right where the installer reads that it is installed:
            the records it wrote, the ones it left as they were, and every
            record or link that did not load, listed under a disclosure. */}
        {localResult.sampleData ? (
          <div className="mt-2 whitespace-normal text-foreground" data-testid="install-sample-data">
            {localResult.sampleData.outcome.written > 0 || localResult.sampleData.outcome.kept > 0 || localResult.sampleData.outcome.heldBack > 0 || localResult.sampleData.reinstall
              || localResult.sampleData.outcome.outside.length > 0 || localResult.sampleData.outcome.noRowToUpdate.length > 0 ? (
              <p>
                {localResult.sampleData.outcome.written > 0
                  ? <>{t('marketplace.detail.sampleDataLoaded', { count: localResult.sampleData.outcome.written })}{' '}</>
                  : null}
                {localResult.sampleData.outcome.kept > 0
                  ? <>{t('marketplace.detail.sampleDataKept', { count: localResult.sampleData.outcome.kept })}{' '}</>
                  : null}
                {/* objectstack#48121 — not loaded because the sample data was removed. They may never have been here. */}
                {localResult.sampleData.outcome.heldBack > 0
                  ? <>{t('marketplace.detail.sampleDataHeldBack', { count: localResult.sampleData.outcome.heldBack })}{' '}</>
                  : null}
                {/* objectstack#39681 — rows written beside the sample records, to
                    objects the package does not define, and updates that found
                    no record: named, so the counts agree with the clear's. */}
                {localResult.sampleData.outcome.outside.length > 0
                  ? <span data-testid="install-sample-data-outside">{t('marketplace.detail.sampleDataOutside', {
                    count: localResult.sampleData.outcome.outside.reduce((n, o) => n + o.count, 0),
                    objects: objectCountList(localResult.sampleData.outcome.outside, objectLabelOf),
                  })}{' '}</span>
                  : null}
                {localResult.sampleData.outcome.noRowToUpdate.length > 0
                  ? <span data-testid="install-sample-data-no-row">{t('marketplace.detail.sampleDataNoRowToUpdate', {
                    count: localResult.sampleData.outcome.noRowToUpdate.reduce((n, o) => n + o.count, 0),
                    objects: objectCountList(localResult.sampleData.outcome.noRowToUpdate, objectLabelOf),
                  })}{' '}</span>
                  : null}
                {/* The held-back sentence already says how to get the sample data. */}
                {localResult.sampleData.reinstall && localResult.sampleData.outcome.heldBack === 0 ? t('marketplace.detail.sampleDataReinstall') : null}
              </p>
            ) : null}
            {localResult.sampleData.outcome.problems > 0 ? (
              <div
                className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-amber-800 dark:text-amber-300"
                data-testid="install-sample-data-problems"
              >
                <p>{t('marketplace.detail.sampleDataProblems', { count: localResult.sampleData.outcome.problems })}</p>
                {localResult.sampleData.outcome.details.length > 0 ? (
                  <details className="mt-1" data-testid="install-sample-data-problem-details">
                    <summary className="cursor-pointer select-none">{t('marketplace.detail.sampleDataProblemDetails')}</summary>
                    <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-y-auto break-words ps-5 text-xs">
                      {localResult.sampleData.outcome.details.map((message, i) => (
                        <li key={i}>{message}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            ) : null}
            {localResult.sampleData.count !== null && localInstall?.manifestId && !localInstall.notLoaded ? (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={openLocalPurgeConfirm}
                disabled={sampleDataBusy !== null}
                data-testid="install-sample-data-clear"
              >
                <Trash2 className="h-4 w-4 me-1.5" aria-hidden="true" />
                {t('marketplace.detail.purgeSampleData')}
              </Button>
            ) : null}
          </div>
        ) : null}
        {/* ADR-0131 D6 — each protection lock the unmanaged copy dropped, as
            the answer states it: the item, the lock and the package's reason
            verbatim, so the operator reads why the vendor locked an item
            before editing it. */}
        {localResult.unmanaged && localResult.unmanaged.strippedLocks.length > 0 ? (
          <div className="mt-2 whitespace-normal" data-testid="unmanaged-stripped-locks">
            <p>{t('marketplace.install.unmanagedStrippedLocks')}</p>
            <ul className="mt-1 list-disc space-y-0.5 ps-5">
              {localResult.unmanaged.strippedLocks.map((entry, i) => (
                <li key={`${entry.type}.${entry.name}.${i}`}>
                  <code className="font-mono text-xs">{entry.type}.{entry.name}</code>
                  {': '}
                  <code className="font-mono text-xs">{entry.lock}</code>
                  {entry.reason ? <>{' — '}{entry.reason}</> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {/* ADR-0090 D5 — local installs land in this runtime's kernel, so
            its suggested audience bindings are confirmable right here. Not
            for an unmanaged copy: nothing is registered under the package. */}
        {localResult.ok && suggestFor && !localResult.unmanaged ? (
          <PackageSuggestedBindings packageId={suggestFor} packageName={suggestedPackageName(suggestFor)} className="mt-2" />
        ) : null}
        {/* The package's connector credentials that still need an
            administrator: set each one here, or skip it for Setup. */}
        {localResult.ok && localResult.credentials ? (
          <ConnectorCredentialsStep
            packageId={localResult.credentials.packageId}
            fallbackNote={localResult.credentials.note}
            className="mt-2"
          />
        ) : null}
      </div>
      <button
        type="button"
        className="text-xs underline opacity-60 hover:opacity-100"
        onClick={() => setLocalResult(null)}
      >
        {t('marketplace.action.dismiss')}
      </button>
    </div>
  );

  // What this environment knows of an installed package without the catalog:
  // drawn where the runtime has no marketplace (objectui#11627), and where the
  // marketplace does not answer with this package (objectstack#45302).
  const hereId = localInstall?.manifestId ?? (cloudInstall || cloudCopy ? packageId ?? null : null);
  const installedHereView = (
    <>
      {hereId && !namingHere && (
        <div className="flex items-start gap-5 flex-wrap sm:flex-nowrap rounded-2xl border bg-gradient-to-br from-primary/5 via-background to-background p-6 sm:p-8">
          <PackageIcon
            displayName={runningName}
            manifestId={hereId}
            className="h-20 w-20 rounded-2xl shadow-sm ring-1 ring-border shrink-0"
            initialClassName="text-3xl font-bold"
          />
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight truncate">{runningName ?? hereId}</h1>
            <div className="text-sm text-muted-foreground mt-2 flex flex-wrap items-center gap-1.5">
              {runningHere?.name && <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted">{hereId}</code>}
              {localInstalledBadge}
              {cloudInstalledBadge}
              {!localInstall && !cloudInstall && cloudCopy && <UnmanagedCopyBadge copy={cloudCopy} />}
              {runningHere && !runningHere.enabled && (
                <Badge variant="outline" data-testid="marketplace-package-disabled">{t('marketplace.detail.disabledBadge')}</Badge>
              )}
            </div>
            {localNotLoadedReason}
            {runningHere?.description && (
              <p className="text-sm sm:text-base text-foreground/80 mt-3 max-w-2xl leading-relaxed">{packageDescription(runningHere)}</p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0 self-start">
            {localMenuWith()}
            {cloudMenu}
            {hostedMenu}
            {!localInstall && !cloudInstall && cloudCopy && <UnmanagedCopyAction copy={cloudCopy} apps={servedApps} />}
          </div>
        </div>
      )}
      {platformUnmetNotice}
      {notLoadedNotice}
      {openAddressesNow}
      {marketplaceEnabled && hereId && hostedOpenAddresses}
      {sampleDataNote}
      {installedSuggestions(hereId, false)}
      {localResultNote(null)}
      {purgeConfirmDialog}
      {earlierSampleDataDialog}
      {leaveBanner}
    </>
  );

  // A CONFIGURATION CONCLUSION, not a load failure -- the same informational
  // state the catalog page renders, so the two pages stop disagreeing about the
  // same runtime (`2573ff434`). Reached by a pasted or bookmarked package URL,
  // the only way in once the catalog and both Home entries are gated.
  //
  // Ahead of the `!isAdmin` branch below deliberately: on a runtime that mounts
  // no marketplace, "there is no marketplace here" is true of every viewer, and
  // `features.marketplace` is public runtime config that any client already
  // reads. Telling an unprivileged operator they lack permission for a surface
  // that exists for nobody is the same misdirection this fix removes.
  //
  // objectui#11627 — that answer covers the REMOTE half of the page only. A
  // runtime with no marketplace can still mount the install-local surface (an
  // offline boot, `OS_CLOUD_URL=off`), and Installed Apps links each local
  // install's Details here; the notice used to be all that page showed, so
  // local reseed / purge had no way in. Now an admin whose package IS a local
  // install also gets its header and local menu, ABOVE the same notice: the
  // catalog fetch, the install-to-cloud CTA, the readme and the version list
  // stay refused exactly as before, and every other viewer sees the notice
  // alone. The local half is ADDED once `listLocalInstalls` answers, so the
  // notice is never painted and then retracted.
  if (!marketplaceEnabled) {
    if (!(supportsLocal && isAdmin && (localInstall || localResult))) return <MarketplaceDisabled />;
    return (
      <div className="mx-auto w-full max-w-6xl flex flex-col gap-6 p-4 sm:p-6">
        {installedHereView}
        <MarketplaceDisabled />
      </div>
    );
  }

  // Ahead of BOTH the loading and the load-failure branches below
  // (objectui#5583): authorization is not a function of whether the fetch
  // succeeded. Sitting behind them, this guard handed a non-admin whose package
  // failed to load the destructive "Failed to load package" card carrying the
  // server's own error message -- a diagnosis about a surface they are not
  // allowed to use -- and reached the refusal only on the paths where the load
  // happened to work. Both fetch effects above are gated on the same predicate,
  // so the refusal also stops the page requesting on behalf of a viewer it has
  // already decided to turn away: the discipline `2573ff434` established on
  // this page for `features.marketplace`, applied to the other predicate that
  // decides the same thing.
  //
  // The server remains the authority on what a non-admin may fetch; this only
  // stops the client doing work it would throw away. It is also the ordering
  // `MarketplacePage` carries after objectui#5557, so the sibling pages now
  // answer one runtime the same way for every viewer.
  // objectui#5619 — a refusal is not a repaint: `MarketplaceAccessDenied` tells
  // a real administrator they lack a grant they hold, and it is the frame they
  // read. The verdict has a third state ("not resolved yet") and this guard is
  // the reason it exists. Ordered AFTER `!marketplaceEnabled` deliberately —
  // that answer is true of every viewer on this runtime and needs no verdict,
  // so the ordering objectui#5557 and `2573ff434` established is untouched — and BEFORE
  // `!isAdmin`, which is the branch that must not fire on a guess.
  //
  // This is NOT the incidental skeleton objectui#5621 removed: that one hid the
  // window behind an unrelated package fetch, for as long as the network
  // happened to take. This waits on the verdict itself and on nothing else, and
  // `isResolved` is already true for any admin the session identifies.
  if (!isResolved) return <MarketplaceResolving />;

  if (!isAdmin) return <MarketplaceAccessDenied />;

  // Without the catalog's answer the page is about what is installed here, so
  // it waits for that reading before it says a package was not found.
  const catalogFailed = !loading && (!!error || !data);
  const readingHere = catalogFailed && (namingHere || (!hereId && !localResult
    && ((supportsLocal && !localRead) || (unlisted && cloudProbedFor !== packageId))));
  if (loading || readingHere) {
    return (
      <div className="mx-auto w-full max-w-6xl flex flex-col gap-6 p-4 sm:p-6">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto w-full max-w-6xl flex flex-col gap-6 p-4 sm:p-6">
        {/* Sized to its words, as on the loaded page: stretched across the
            row it would run under the shell's corner Ask AI button. */}
        <Button variant="ghost" size="sm" className="self-start -ms-2 text-muted-foreground hover:text-foreground" onClick={() => navigate(`${basePath}/system/marketplace`)}>
          <ArrowLeft className="h-4 w-4 me-1.5" aria-hidden="true" />
          {t('marketplace.back')}
        </Button>
        {installedHereView}
        {unlisted && hereId ? (
          <p className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="marketplace-package-unlisted">
            <Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            {t('marketplace.detail.unlisted')}
          </p>
        ) : !(unlisted && localResult) && (
          <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <AlertCircle className="h-4 w-4 mt-0.5 text-destructive" aria-hidden="true" />
            <div>
              <div className="font-medium text-destructive">{t('marketplace.load.packageFailed')}</div>
              {/* The catalog's "not found" is the server's word; the page says it
                  in the reader's language, unless the ledger could not be read
                  and the app may be installed after all. */}
              <div className="text-muted-foreground mt-1">{(unlisted ? localRead?.error : error) ?? t('marketplace.load.notFound')}</div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const pkg = data.package;
  const loc = localizePackage(pkg as any, language);
  // The version that string names: its languages are the ones the page draws.
  const latestServedVersion = pkg.latest_version ?? prereleaseOffer ?? data.versions[0] ?? null;
  // The version whose disclosures the install surfaces draw.
  const offeredVersion = pkg.latest_version ?? prereleaseOffer;
  // PD4 (ADR-0025 §3.11): code-bearing packages must disclose + be acknowledged.
  const containsCode = !!offeredVersion?.contains_code;
  // cloud#4305 — which code-plugin versions to mark as refused. With no
  // install-local surface (`supportsLocal`, the read `primaryAction` branches
  // on) this page installs through the control plane's install door: from a
  // hosted environment's console via the same-origin cloud-connection proxy,
  // from the control plane's own console into the environment picked. That
  // door installs into hosted environments only and refuses every code-plugin
  // version (`artifact_kind: 'plugin'`, served as `contains_code`) with 422
  // CODE_PLUGIN_UNSUPPORTED. A self-hosted runtime installs through its own
  // install-local door and marks none.
  const codePluginsRefused = !supportsLocal;
  // ADR-0010 version lifecycle: installed cloud env is on an OLDER version than
  // the package's latest published → surface an update affordance. OLDER is
  // SemVer precedence, not inequality (objectui#10899): an env holding a newer
  // version than the latest approved one is not offered a "downgrade update".
  // The `'installed'` sentinel (version unknown) has no precedence, so it never
  // claims an update either.
  const cloudUpdateAvailable = updateTarget(cloudInstalledVersion, latestVersion) !== null;
  // objectstack#39472 — a loaded local install at a version that compares
  // OLDER than the latest: installing over it is the update, so the button,
  // the confirm's title, opening line and action name the update, not a
  // reinstall. A not-loaded install (the repair) and a version that does not
  // compare keep Reinstall.
  const localUpdate = !!localInstall && !localInstall.notLoaded && !!latestVersion
    && compareVersionPrecedence(localInstall.version, latestVersion) === -1;

  // ADR-0131 D6 — where the package permits more than one mode, the install
  // waits for the operator's pick.
  // On the hosted path the choice belongs to an install, not to the update of a
  // copy this environment already holds.
  // objectstack#39881 — a copy this hosted environment holds is installed: no
  // pick and no install (the door refuses a second copy of the same package).
  const hostedCopy = !supportsLocal && !localInstall && !cloudInstalledVersion ? cloudCopy : null;
  const modeChoiceShown = supportsLocal || (hostedModeDoor && !cloudInstalledVersion && !hostedCopy);
  const installModeUnpicked = modeChoiceShown && !!offeredInstallModes && !chosenMode;
  const primaryDisabled = !latestVersion || unfitVersion !== null || installingLocal || installing || installModeUnpicked || (!supportsLocal && !!cloudInstalledVersion && !cloudUpdateAvailable);
  // The reason Install is disabled, when the version this system cannot run or
  // the missing pick is what disables it:
  // the console's convention for a disabled control (`DeclaredActionsBar`'s
  // `actions.notAvailableForRecord`) — a focusable wrapper that opens it on
  // hover and focus, and an accessible description on the button and on the
  // wrapper, so a screen reader hears it with the tooltip closed.
  const primaryReason = installingLocal || installing || !latestVersion
    ? undefined
    : unfitVersion
      ? unfitVersion.title
      : installModeUnpicked ? t('marketplace.install.mode.required') : undefined;
  const primaryReasonId = 'install-disabled-reason';
  const localPreviewRead = previewRead && previewRead.packageId === packageId ? previewRead : null;
  // objectstack#31542 — the existing objects the install changes: the catalog's
  // `object_extensions` for the version installed (`latest`); on a catalog that
  // does not serve the key, the same reading of the manifest read above. No
  // manifest read on this runtime, or none readable: `null`, "could not read".
  // objectstack#39437 — a target the package itself defines (one module
  // extending another module's object) is not an existing object: the catalog's
  // list is read without the objects the served manifest defines, so it waits
  // for that read where one is made. A manifest that cannot be read leaves the
  // catalog's list as served: what the package owns is then unknown.
  const catalogExtensions = offeredVersion?.object_extensions;
  const manifestRead = !!getRuntimeConfig().features.installLocal || !!getCloudBase();
  const objectExtensions: ObjectExtensionsReading = catalogExtensions !== undefined
    ? !catalogExtensions || !manifestRead
      ? catalogExtensions
      : !localPreviewRead
        ? undefined
        : localPreviewRead.preview
          ? extensionsBeyondPackage(catalogExtensions, localPreviewRead.preview.definedObjects)
          : catalogExtensions
    : !manifestRead
      ? null
      : !localPreviewRead
        ? undefined
        : localPreviewRead.preview?.objectExtensions ?? null;
  // While the manifest is read, the catalog's list as served decides the
  // acknowledgment: a platform (`sys_*`) target is never one the package
  // defines, so the filter above cannot remove it, and Install stays held
  // until the list is drawn and its acknowledgment given.
  const extensionsUnacknowledged = needsPlatformAcknowledgment(
    objectExtensions === undefined && catalogExtensions ? catalogExtensions : objectExtensions,
  ) && !extensionsAcknowledged;
  const primaryAction = supportsLocal
    ? {
      label: installingLocal
        ? (installPhase ? t(`marketplace.install.progressPhase.${installPhase.phase}`) : t('marketplace.action.working'))
        : localUpdate
          ? t('marketplace.install.updateTo', { version: latestVersion })
          : localInstall
            ? t('marketplace.action.reinstall')
            : t('marketplace.action.install'),
      onClick: doInstallLocal,
    }
    : {
      label: installing
        ? (dialogUpdate ? t('marketplace.action.updating') : t('marketplace.action.installing'))
        : cloudInstalledVersion
          ? (cloudUpdateAvailable
              // No `version` argument: `marketplace.action.updateTo` reads a bare
              // `Update` in all ten packs, so i18next had nothing to interpolate
              // and silently dropped it (objectui#3845). Its sister
              // `marketplace.install.updateTo` below DOES render the version —
              // whether this button should too is a copy decision, not a fix.
              ? t('marketplace.action.updateTo', { defaultValue: 'Update' })
              : t('marketplace.action.installed', { defaultValue: 'Installed' }))
          : t('marketplace.action.installToCloud'),
      // objectui#12146 — "Update" opens the dialog as an update of the copy
      // this environment holds, naming both versions; every other state opens
      // it as the install dialog, unchanged.
      onClick: () => void openInstall(cloudUpdateAvailable && cloudInstalledVersion && latestVersion
        ? { from: cloudInstalledVersion, to: latestVersion }
        : null),
    };

  // objectstack#48215 — said under the header and in each install dialog.
  const prereleaseNote = prereleaseOffer && (
    <p className="text-sm text-muted-foreground" data-testid="marketplace-prerelease-note">
      {t('marketplace.detail.prereleaseOnly', { version: prereleaseOffer.version })}
    </p>
  );

  // The update dialog's notice for a major-version jump, and the side-panel
  // entry its release-notes link points at: the target version's, when the
  // panel lists that version with notes. No notes, no link.
  const majorJump = !!dialogUpdate && majorOf(dialogUpdate.to) > majorOf(dialogUpdate.from);
  const targetNotes = dialogUpdate
    ? data.versions.find((v) => v.version === dialogUpdate.to && !!v.release_notes?.trim())
    : undefined;

  // The listing's taxonomy (`marketplaceTaxonomy.ts`): every business
  // function in the listing's order, the industries, the solution type, and
  // Beta. An undeclared solution type reads as the spec's default, as the
  // catalog page filters and counts it; the other facets draw nothing when the
  // listing carries none.
  const taxonomy = readListingTaxonomy(pkg);
  const taxonomyGroups = [
    {
      key: 'solutionType',
      label: t('marketplace.facet.solutionType'),
      values: [t(`marketplace.solutionType.${effectiveSolutionType(taxonomy)}`)],
    },
    taxonomy.businessFunctions.length > 0 && {
      key: 'businessFunction',
      label: t('marketplace.facet.businessFunction'),
      values: taxonomy.businessFunctions.map((v) => t(`marketplace.businessFunction.${v}`)),
    },
    taxonomy.industries.length > 0 && {
      key: 'industry',
      label: t('marketplace.facet.industry'),
      values: taxonomy.industries.map((v) => t(`marketplace.industry.${v}`)),
    },
  ].filter((g): g is { key: string; label: string; values: string[] } => !!g);

  // ADR-0131 D6 — the install modes the manifest permits, as the operator's
  // choice: drawn only where it permits more than one. A package that permits
  // only `unmanaged` draws no choice, but says what its install does before
  // the click, since that install is a copy rather than the registration every
  // install was before the key existed.
  // Not offered for a version this system cannot run: no mode installs it.
  const installModeChoice = unfitVersion ? null : modeChoiceShown && offeredInstallModes ? (
    <div className="mt-4 max-w-2xl space-y-2" data-testid="install-mode-choice">
      <p id="install-mode-label" className="text-sm font-medium">{t('marketplace.install.mode.label')}</p>
      <RadioGroup
        value={chosenMode}
        onValueChange={(v) => {
          const mode = offeredInstallModes.find((m) => m === v);
          setModePick(mode && packageId ? { packageId, mode } : null);
        }}
        aria-labelledby="install-mode-label"
        disabled={installingLocal || installing}
        className="gap-3"
      >
        {offeredInstallModes.map((mode) => (
          <div key={mode} className="flex items-start gap-2">
            <RadioGroupItem value={mode} id={`install-mode-${mode}`} className="mt-0.5" />
            <Label htmlFor={`install-mode-${mode}`} className="grid gap-0.5 font-normal cursor-pointer">
              <span className="font-medium">
                {mode === 'managed' ? t('marketplace.install.mode.managed') : t('marketplace.install.mode.unmanaged')}
              </span>
              <span className="text-xs text-muted-foreground">
                {mode === 'managed' ? t('marketplace.install.mode.managedHint') : t('marketplace.install.mode.unmanagedHint')}
              </span>
            </Label>
          </div>
        ))}
      </RadioGroup>
    </div>
  ) : modeChoiceShown && declaredModes?.length === 1 && declaredModes[0] === 'unmanaged' ? (
    <p className="mt-3 max-w-2xl text-sm text-muted-foreground" data-testid="install-mode-sole">
      <span className="font-medium text-foreground">{t('marketplace.install.mode.unmanaged')}</span>
      {': '}
      {t('marketplace.install.mode.unmanagedHint')}
    </p>
  ) : null;

  const primaryButton = (
    <Button
      onClick={primaryAction.onClick}
      disabled={primaryDisabled}
      aria-describedby={primaryReason ? primaryReasonId : undefined}
      size="lg"
      className="min-w-[8rem]"
    >
      <Download className="h-4 w-4 me-1.5" aria-hidden="true" />
      {primaryAction.label}
    </Button>
  );
  // A natively disabled button fires no pointer or focus events, so the
  // wrapping span is the tooltip trigger and the Tab stop.
  const primaryControl = primaryReason ? (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            aria-describedby={primaryReasonId}
            data-disabled-reason=""
            className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {primaryButton}
            <span id={primaryReasonId} className="sr-only">{primaryReason}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          <p>{primaryReason}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ) : primaryButton;
  const upToDateStatus = (
    <span
      role="status"
      data-testid="marketplace-up-to-date"
      className="inline-flex h-11 items-center gap-1.5 rounded-md border px-4 text-sm font-medium text-muted-foreground"
    >
      {installingLocal
        ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        : <CheckCircle2 className="h-4 w-4 text-green-600" aria-hidden="true" />}
      {installingLocal
        ? (installPhase ? t(`marketplace.install.progressPhase.${installPhase.phase}`) : t('marketplace.action.working'))
        : t('marketplace.detail.upToDate')}
    </span>
  );
  const reinstallMenuItem = (
    <>
      <DropdownMenuItem onSelect={doInstallLocal} disabled={primaryDisabled} data-testid="marketplace-menu-reinstall">
        <Download className="h-4 w-4 me-2" aria-hidden="true" />
        {t('marketplace.action.reinstall')}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );

  return (
    <div className="mx-auto w-full max-w-6xl flex flex-col gap-6 p-4 sm:p-6">
      <Button variant="ghost" size="sm" className="self-start -ms-2 text-muted-foreground hover:text-foreground" onClick={() => navigate(`${basePath}/system/marketplace`)}>
        <ArrowLeft className="h-4 w-4 me-1.5" aria-hidden="true" />
        {t('marketplace.back')}
      </Button>

      <div className="flex items-start gap-5 flex-wrap sm:flex-nowrap rounded-2xl border bg-gradient-to-br from-primary/5 via-background to-background p-6 sm:p-8">
        <PackageIcon
          iconUrl={pkg.icon_url}
          displayName={loc.displayName}
          manifestId={pkg.manifest_id}
          className="h-20 w-20 rounded-2xl shadow-sm ring-1 ring-border shrink-0"
          initialClassName="text-3xl font-bold"
        />
        {/* [#40908] On a phone the header wraps: the title column keeps a
            readable width and the install button drops below it, instead of
            the button (now naming the install's phase) squeezing the title. */}
        <div className="flex-1 min-w-[12rem] sm:min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight truncate">{loc.displayName || pkg.manifest_id}</h1>
            {pkg.homepage_url && (
              <a
                href={pkg.homepage_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                title={t('marketplace.detail.homepage')}
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{t('marketplace.detail.homepage')}</span>
              </a>
            )}
          </div>
          <div className="text-sm text-muted-foreground mt-2 flex flex-wrap items-center gap-1.5">
            <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted">{pkg.manifest_id}</code>
            {latestVersion && <Badge variant="outline">{t('marketplace.versionBadge', { version: latestVersion })}</Badge>}
            {prereleaseOffer && <Badge variant="secondary" data-testid="marketplace-detail-prerelease">{t('marketplace.detail.prerelease')}</Badge>}
            {unfitVersion?.unfit === 'version' && <VersionUnfitBadge />}
            {pkg.publisher && pkg.publisher !== 'private' && (
              <Badge variant={pkg.publisher === 'objectstack' ? 'default' : 'secondary'}>{pkg.publisher}</Badge>
            )}
            {taxonomy.beta && (
              <Badge variant="secondary" data-testid="marketplace-detail-beta">{t('marketplace.maturity.beta')}</Badge>
            )}
            {pkg.license && <Badge variant="outline" className="font-normal">{pkg.license}</Badge>}
            {localInstalledBadge}
            {cloudInstalledBadge}
            {hostedCopy && <UnmanagedCopyBadge copy={hostedCopy} />}
            {cloudUpdateAvailable && latestVersion && <UpdateAvailableBadge version={latestVersion} />}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5" data-testid="marketplace-detail-taxonomy">
            {taxonomyGroups.map((group) => (
              <div
                key={group.key}
                role="group"
                aria-label={group.label}
                className="flex flex-wrap items-center gap-1.5"
                data-testid={`marketplace-detail-${group.key}`}
              >
                <span className="text-xs text-muted-foreground" aria-hidden="true">{group.label}</span>
                {group.values.map((value) => (
                  <Badge key={value} variant="outline" className="font-normal">{value}</Badge>
                ))}
              </div>
            ))}
            {/* Every language the latest version ships, with coverage. */}
            <DetailLanguagesGroup version={latestServedVersion} />
          </div>
          {localNotLoadedReason}
          {loc.description && (
            <p className="text-sm sm:text-base text-foreground/80 mt-3 max-w-2xl leading-relaxed">{loc.description}</p>
          )}
          {prereleaseNote && <div className="mt-3 max-w-2xl">{prereleaseNote}</div>}
          {installModeChoice}
        </div>
        <div className="flex items-center gap-2 shrink-0 self-start">
          {localUpToDate
            ? upToDateStatus
            : hostedCopy
              ? <UnmanagedCopyAction copy={hostedCopy} apps={servedApps} />
              : primaryControl}
          {localMenuWith(localUpToDate ? reinstallMenuItem : null)}
          {cloudMenu}
          {hostedMenu}
        </div>
      </div>

      {/* Not beside the refusal of an install just tried, which says the same. */}
      {unfitVersion && !localResult?.refusal && <VersionUnfitNote refusal={unfitVersion} />}
      {platformUnmetNotice}
      {notLoadedNotice}
      {openAddressesNow}
      {!installOpen && hostedOpenAddresses}
      {sampleDataNote}

      {!installOpen && deployNote}
      {!installOpen && <ServedInstallNote state={served.state} onCheckAgain={checkServedAgain} />}
      {!installOpen && <InstallElapsedHint startedAt={installStartedAt} progress={installPhase} className="mt-1" />}

      {installedSuggestions(pkg.manifest_id, !!localResult?.ok && !localResult.unmanaged)}

      {localResultNote(pkg.manifest_id)}
      {purgeConfirmDialog}
      {earlierSampleDataDialog}
      {leaveBanner}

      {/* `min-w-0` on each cell: a grid item's automatic minimum is its content's
          width, so a long line in the README would widen the page past its edge
          instead of scrolling inside its own block. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('marketplace.detail.about')}</CardTitle>
            </CardHeader>
            <CardContent>
              {loc.readme ? (
                <MarkdownText source={loc.readme} />
              ) : (
                <p className="text-sm text-muted-foreground">{t('marketplace.detail.noReadme')}</p>
              )}
            </CardContent>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('marketplace.detail.versions')}</CardTitle>
            </CardHeader>
            <CardContent>
              {data.versions.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('marketplace.detail.noApprovedVersions')}</p>
              ) : (
                <ul className="space-y-3">
                  {data.versions.map((v) => (
                    <li
                      key={v.id}
                      id={versionEntryId(v.version)}
                      tabIndex={-1}
                      className="space-y-1 rounded-sm text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5">
                          <Package className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                          <code className="font-mono">v{v.version}</code>
                          {v.is_prerelease && <Badge variant="outline" className="text-xs">{t('marketplace.detail.prerelease')}</Badge>}
                          {codePluginsRefused && v.contains_code && (
                            <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
                              {t('marketplace.detail.notInstallableHosted')}
                            </Badge>
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {v.published_at ? formatDate(v.published_at, undefined, { locale: displayLocale, alwaysShowYear: true }) : '\u2014'}
                        </span>
                      </div>
                      {codePluginsRefused && v.contains_code && (
                        <p className="ps-5 text-xs text-muted-foreground">
                          {t('marketplace.detail.notInstallableHostedReason')}
                        </p>
                      )}
                      <VersionReleaseNotes text={v.release_notes} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* objectstack#30325 — the confirm in front of a local Install: what the
          install adds, read from the manifest it installs, and the grants it
          will suggest. Its Install runs the install as the button did. */}
      <AlertDialog open={confirmLocalOpen} onOpenChange={setConfirmLocalOpen}>
        <AlertDialogContent data-testid="install-preview-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {localUpdate
                ? t('marketplace.update.dialogTitle', { name: loc.displayName })
                : localInstall
                ? t('marketplace.install.preview.reinstallTitle', { name: loc.displayName })
                : t('marketplace.install.preview.title', { name: loc.displayName })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {!localPreviewRead
                ? t('marketplace.install.preview.reading')
                : localPreviewRead.preview
                  ? localUpdate
                    ? t('marketplace.install.preview.updateIntro', { version: latestVersion, from: localInstall!.version })
                    : t(localInstall ? 'marketplace.install.preview.reinstallIntro' : 'marketplace.install.preview.intro')
                  : t('marketplace.install.preview.unreadable')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {localPreviewRead?.preview && (
            <div className="space-y-3 text-sm" data-testid="install-preview">
              <dl className="grid grid-cols-[auto_auto] justify-start gap-x-6 gap-y-1">
                <dt className="text-muted-foreground">{t('marketplace.install.preview.objects')}</dt>
                <dd className="font-medium tabular-nums" data-testid="install-preview-objects">{localPreviewRead.preview.objects}</dd>
                <dt className="text-muted-foreground">{t('marketplace.install.preview.permissionSets')}</dt>
                <dd className="font-medium tabular-nums" data-testid="install-preview-permission-sets">{localPreviewRead.preview.permissionSets}</dd>
                <dt className="text-muted-foreground">{t('marketplace.install.preview.sampleRecords')}</dt>
                <dd className="font-medium tabular-nums" data-testid="install-preview-sample-records">
                  {localPreviewRead.preview.sampleRecordsByLanguage
                    // objectstack#39802 — once the runtime has said which
                    // language the samples load in, the count for that
                    // language; until then (or when it could not say), that
                    // the count depends on it.
                    ? confirmReadings.seedLocale !== 'reading' && confirmReadings.seedLocale !== null
                      ? (() => {
                        const forLocale = sampleRecordsForLocale(
                          localPreviewRead.preview?.sampleDatasets ?? [],
                          confirmReadings.seedLocale.locale,
                        );
                        return forLocale.atMost
                          ? t('marketplace.install.preview.atMost', { count: forLocale.count })
                          : forLocale.count;
                      })()
                      : t('marketplace.install.preview.byLanguage')
                    : localPreviewRead.preview.sampleRecordsAtMost
                      ? t('marketplace.install.preview.atMost', { count: localPreviewRead.preview.sampleRecords })
                      : localPreviewRead.preview.sampleRecords}
                </dd>
                {localPreviewRead.preview.sampleRecordsByLanguage && (
                  <>
                    <dt className="text-muted-foreground">{t('marketplace.install.preview.sampleLanguage')}</dt>
                    <dd className="font-medium" data-testid="install-preview-sample-language">
                      {confirmReadings.seedLocale === 'reading'
                        ? t('marketplace.install.preview.sampleLanguageReading')
                        : confirmReadings.seedLocale === null
                          ? t('marketplace.install.preview.byLanguage')
                          : confirmReadings.seedLocale.locale === null
                            ? t('marketplace.install.preview.sampleLanguageAll')
                            : languageName(confirmReadings.seedLocale.locale, displayLocale)}
                    </dd>
                  </>
                )}
              </dl>
              {/* objectstack#39681 — the samples load in another language than
                  the one the installer reads: said before the click, with the
                  page where the organization's language is set. */}
              {localPreviewRead.preview.sampleRecordsByLanguage
                && confirmReadings.seedLocale !== null && confirmReadings.seedLocale !== 'reading'
                && seedLanguageDiffers(confirmReadings.seedLocale.locale, language) && (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-amber-800 dark:text-amber-300" data-testid="install-preview-language-mismatch">
                  {t('marketplace.install.preview.languageMismatch', {
                    seed: languageName(confirmReadings.seedLocale.locale!, displayLocale),
                    console: languageName(language, displayLocale),
                  })}{' '}
                  <a
                    className="underline"
                    href="/apps/setup/system/settings/localization"
                    onClick={(e) => { e.preventDefault(); setConfirmLocalOpen(false); navigate('/apps/setup/system/settings/localization'); }}
                    data-testid="install-preview-language-settings"
                  >
                    {t('marketplace.install.preview.languageSettings')}
                  </a>
                </p>
              )}
              {localPreviewRead.preview.sampleRecords > 0 && (
                <p className="text-muted-foreground">{t('marketplace.install.preview.sampleNote')}</p>
              )}
              <NeededRecordsNote
                preview={localPreviewRead.preview}
                locale={confirmReadings.seedLocale === 'reading' || confirmReadings.seedLocale === null ? undefined : confirmReadings.seedLocale.locale}
              />
              {localPreviewRead.preview.suggestedGrants.some((set) => !confirmReadings.acceptedGrants.has(set)) && (
                <ul className="space-y-1" data-testid="install-preview-suggestions">
                  {localPreviewRead.preview.suggestedGrants.filter((set) => !confirmReadings.acceptedGrants.has(set)).map((set) => (
                    // objectstack#39802, #40900 — the set's label in the reader's
                    // language, its name only without one.
                    <li key={set}>{t('marketplace.install.preview.suggestsEveryone', { set: localPreviewRead.preview ? suggestedGrantLabel(localPreviewRead.preview, set, language) : set })}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {prereleaseNote}
          {/* objectstack#39472 — an install over this package (a reinstall or an
              update) registers the package again and leaves its paired
              customization package's items as they are: said before the click.
              An unmanaged copy is another install, and says nothing here. */}
          {localInstall && requestedInstallMode !== 'unmanaged' && (
            <p className="text-sm text-muted-foreground" data-testid="install-preview-keeps-customizations">
              {t('marketplace.install.preview.keepsCustomizations', { name: loc.displayName })}
            </p>
          )}
          <ObjectExtensionDisclosure
            extensions={objectExtensions}
            acknowledged={extensionsAcknowledged}
            onAcknowledgedChange={setExtensionsAcknowledged}
            idPrefix="install-preview-object-extensions"
          />
          {/* The check can answer while this dialog is open. */}
          {unfitVersion && <VersionUnfitNote refusal={unfitVersion} />}
          {localPending && <InstallConfirmFindings refusal={localPending.pending} door="runtime" />}
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="install-preview-confirm"
              disabled={extensionsUnacknowledged || unfitVersion !== null}
              onClick={() => { void runInstallLocal(); }}
            >
              {localPending
                ? t(installConfirmActionKey(localPending.pending.family))
                : localUpdate
                  ? t('marketplace.action.updateTo')
                  : localInstall ? t('marketplace.action.reinstall') : t('marketplace.action.install')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={installOpen} onOpenChange={(o) => { setInstallOpen(o); if (!o) { setInstallResult(null); setAcknowledged(false); } }}>
        <DialogContent
          onCloseAutoFocus={(e) => {
            // The release-notes link closed the dialog: focus (and so scroll
            // to) the notes it named, not the button that opened the dialog.
            const target = focusOnCloseRef.current;
            focusOnCloseRef.current = null;
            const el = target ? document.getElementById(target) : null;
            if (!el) return;
            e.preventDefault();
            el.focus();
            el.scrollIntoView?.({ block: 'center' });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {dialogUpdate
                ? t('marketplace.update.dialogTitle', { name: loc.displayName || pkg.manifest_id })
                : t('marketplace.install.dialogTitle', { name: loc.displayName || pkg.manifest_id })}
            </DialogTitle>
            <DialogDescription>
              {getRuntimeConfig().defaultEnvironmentId
                ? (dialogUpdate
                    ? t('marketplace.update.dialogDescCurrent', { host: typeof window !== 'undefined' ? window.location.host : '' })
                    : t('marketplace.install.dialogDescCurrent', { host: typeof window !== 'undefined' ? window.location.host : '' }))
                : (dialogUpdate
                    ? t('marketplace.update.dialogDescPicker')
                    : t('marketplace.install.dialogDescPicker'))}
            </DialogDescription>
          </DialogHeader>
          {prereleaseNote}

          {/* objectui#12146 — an update names the version it moves from and the
              one it moves to, and a major-version jump says so in one line that
              links to the target version's notes in the side panel. */}
          {dialogUpdate && (
            <div className="space-y-2">
              <p data-testid="update-versions" className="font-mono text-sm">
                {t('marketplace.versionBadge', { version: dialogUpdate.from })}
                {' → '}
                {t('marketplace.versionBadge', { version: dialogUpdate.to })}
              </p>
              {majorJump && (
                <p
                  data-testid="update-major-notice"
                  className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-400"
                >
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    {t('marketplace.update.majorNotice', {
                      fromMajor: majorOf(dialogUpdate.from),
                      toMajor: majorOf(dialogUpdate.to),
                    })}
                    {targetNotes ? (
                      <>
                        {' '}
                        <a
                          href={`#${versionEntryId(targetNotes.version)}`}
                          className="font-medium underline underline-offset-2"
                          onClick={(e) => {
                            e.preventDefault();
                            focusOnCloseRef.current = versionEntryId(targetNotes.version);
                            setInstallOpen(false);
                          }}
                        >
                          {t('marketplace.update.releaseNotes', { version: targetNotes.version })}
                        </a>
                      </>
                    ) : null}
                  </span>
                </p>
              )}
            </div>
          )}

          {envsLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : envsError ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 mt-0.5 text-amber-600" aria-hidden="true" />
                <div className="flex-1">{envsError}</div>
              </div>
              {/* The control plane's declared console home page when the
                  runtime serves one (objectstack#34622), else the upstream
                  cloud's origin, and only when the runtime named one. An empty
                  base used to fall back to a composed vendor URL that 404'd
                  (objectui#7253); an `href=""` would reload this page. */}
              {(getCloudHomeUrl() ?? cloudConsoleUrl()) ? (
                <a href={getCloudHomeUrl() ?? cloudConsoleUrl()} target="_blank" rel="noopener noreferrer">
                  <Button variant="outline" size="sm" className="w-full">
                    <ExternalLink className="h-4 w-4 me-1.5" aria-hidden="true" />
                    {t('marketplace.action.openOnCloud')}
                  </Button>
                </a>
              ) : null}
            </div>
          ) : getRuntimeConfig().defaultEnvironmentId ? (
            // objectui#12146 — no "Include sample data" on an update: the page
            // offers sample data for an installed copy through its own action.
            dialogUpdate ? null : (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="seed"
                  checked={seedSampleData}
                  onCheckedChange={(c) => setSeedSampleData(c === true)}
                />
                <Label htmlFor="seed" className="text-sm font-normal cursor-pointer">
                  {t('marketplace.install.includeSampleData')}
                </Label>
              </div>
            )
          ) : envs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('marketplace.install.noEnvs')}</p>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="env-select">{t('marketplace.install.environment')}</Label>
                <Select value={selectedEnv} onValueChange={(env) => { setSelectedEnv(env); served.reset(); }}>
                  <SelectTrigger id="env-select">
                    <SelectValue placeholder={t('marketplace.install.environmentPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {envs.map((e) => {
                      const installedHere = envInstallMap[e.id];
                      // Same precedence rule as `cloudUpdateAvailable` above.
                      const hasUpdate = !!installedHere && !!latestVersion
                        && isNewerVersion(latestVersion, installedHere);
                      return (
                        <SelectItem key={e.id} value={e.id}>
                          {e.display_name || e.hostname || e.id}
                          {e.plan && <span className="text-muted-foreground"> · {e.plan}</span>}
                          {installedHere && (
                            hasUpdate
                              ? <span className="text-amber-600"> · {t('marketplace.install.updateTo', { defaultValue: 'Update \u2192 v{{version}}', version: latestVersion })}</span>
                              : <span className="text-muted-foreground"> · {t('marketplace.install.installedVersion', { defaultValue: 'Installed v{{version}}', version: installedHere })}</span>
                          )}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              {!dialogUpdate && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="seed"
                    checked={seedSampleData}
                    onCheckedChange={(c) => setSeedSampleData(c === true)}
                  />
                  <Label htmlFor="seed" className="text-sm font-normal cursor-pointer">
                    {t('marketplace.install.includeSampleData')}
                  </Label>
                </div>
              )}
            </div>
          )}

          {namespaceFieldShown && !envsError && (
            <div className="space-y-1.5" data-testid="install-target-namespace" data-state={namespaceLoading ? 'loading' : (namespaceError ? 'refused' : 'ready')}>
              <Label htmlFor="install-target-namespace-input">{t('marketplace.install.targetNamespace.label')}</Label>
              {namespaceLoading ? (
                <Skeleton className="h-9 w-full" data-testid="install-target-namespace-loading" />
              ) : (
                <Input
                  id="install-target-namespace-input"
                  ref={namespaceInputRef}
                  value={targetNamespace}
                  onChange={(e) => { setTargetNamespace(e.target.value); setNamespaceError(null); }}
                  placeholder={t('marketplace.install.targetNamespace.placeholder')}
                  disabled={installing || installResult?.ok === true}
                  aria-invalid={namespaceError ? true : undefined}
                  aria-describedby={namespaceError ? 'install-target-namespace-error' : 'install-target-namespace-hint'}
                  autoComplete="off"
                  spellCheck={false}
                  className="font-mono"
                />
              )}
              {namespaceError ? (
                <p id="install-target-namespace-error" role="alert" className="text-sm text-destructive">{namespaceError}</p>
              ) : (
                <p id="install-target-namespace-hint" className="text-xs text-muted-foreground">
                  {namespaceDefault !== null && namespaceDefault.packageId === packageId && namespaceDefault.value === null
                    ? t('marketplace.install.targetNamespace.noDefault')
                    : t('marketplace.install.targetNamespace.hint')}
                </p>
              )}
            </div>
          )}

          {/* objectstack#48059 — what comes whether or not the box above is ticked,
              for a copy the environment's own install door makes. What a managed
              hosted install loads is the control plane's to say. */}
          {!envsError && !dialogUpdate && hostedInstallMode === 'unmanaged' && <NeededRecordsNote preview={localPreviewRead?.preview} />}

          {/* objectstack#31542 — every package, not only code: the existing
              objects it changes, platform objects flagged and acknowledged. */}
          {!envsError && (
            <ObjectExtensionDisclosure
              extensions={objectExtensions}
              acknowledged={extensionsAcknowledged}
              onAcknowledgedChange={setExtensionsAcknowledged}
              idPrefix="install-object-extensions"
            />
          )}

          {!envsError && <SchemaUpgradeFindings plan={schemaUpgradePlan} refused={schemaUpgrade.refused} />}
          {!envsError && accessPending && <InstallConfirmFindings refusal={accessPending} door="controlPlane" />}

          {containsCode && !envsError && (
            <div className="space-y-3">
              <PluginDisclosure version={offeredVersion} />
              <div className="flex items-start gap-2">
                <Checkbox
                  id="ack-perms"
                  checked={acknowledged}
                  onCheckedChange={(c) => setAcknowledged(c === true)}
                />
                <Label htmlFor="ack-perms" className="text-sm font-normal cursor-pointer leading-snug">
                  {t('marketplace.disclosure.acknowledge', {
                    defaultValue: 'I understand this package runs code and grants the permissions above.',
                  })}
                </Label>
              </div>
            </div>
          )}

          <InstallElapsedHint startedAt={installStartedAt} />

          {deployNote || (served.state && <ServedInstallNote state={served.state} onCheckAgain={checkServedAgain} />) || (installResult && (
            <div role="status" className={`rounded-md border p-3 text-sm ${installResult.ok ? 'border-green-500/30 bg-green-500/5 text-green-700' : 'border-destructive/30 bg-destructive/5 text-destructive'}`}>
              {installResult.refusal ? <InstallRefusalText refusal={installResult.refusal} /> : installResult.message}
            </div>
          ))}
          {(deploy || served.state || installResult?.landed) && hostedOpenAddresses}

          {/* ADR-0090 D5 — after a successful install into THIS runtime,
              surface the package's suggested audience bindings for the admin
              to confirm or dismiss (the server never auto-binds). Cross-env
              installs are resolved from that env's own Studio instead.
              objectui#12087 — mounted once the app is SERVED: the panel reads
              this runtime once, on mount, and before that the runtime still
              serves the kernel from before the install. */}
          {deploy?.phase === 'served'
            && getRuntimeConfig().defaultEnvironmentId
            && getRuntimeConfig().defaultEnvironmentId === selectedEnv && (
            <PackageSuggestedBindings packageId={pkg.manifest_id} packageName={suggestedPackageName(pkg.manifest_id)} />
          )}

          {/* The package's connector credentials, read from this runtime's
              credential listing: so only for an install into this runtime,
              and only once served, when its connectors exist here. */}
          {deploy?.phase === 'served'
            && getRuntimeConfig().defaultEnvironmentId
            && getRuntimeConfig().defaultEnvironmentId === selectedEnv && (
            <ConnectorCredentialsStep packageId={pkg.manifest_id} />
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setInstallOpen(false)}>{t('marketplace.action.close')}</Button>
            {!envsError && (
              <Button
                onClick={doInstall}
                disabled={!selectedEnv || installing || installResult?.ok === true || deploy !== null || served.state !== null || (containsCode && !acknowledged) || extensionsUnacknowledged || namespaceLoading || schemaUpgradePlan.status === 'loading'}
              >
                {accessPending && !installing
                  ? t(installConfirmActionKey('accessUpgrade'))
                  : schemaUpgradePlan.status === 'confirm' && !installing
                  ? t('marketplace.install.schemaUpgrade.confirm')
                  : dialogUpdate
                    ? (installing ? t('marketplace.action.updating') : t('marketplace.action.updateTo', { defaultValue: 'Update' }))
                    : (installing ? t('marketplace.action.installing') : t('marketplace.action.install'))}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
