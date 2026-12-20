// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The topics the two upgrade reports raise (`access-upgrade-report.ts`,
 * `upgrade-impact-report.ts`, both delivered by `upgrade-report-delivery.ts`),
 * as the messaging service's topic registry describes them to an administrator
 * picking a topic (ruling 7409753977 on #39412: each sending feature registers
 * its own topics). These are every topic this package emits.
 *
 * Each text is a catalog key of this package's own bundle (the `messages`
 * group, `translations/upgrade-report-topics.ts`) with its English entry as the
 * fallback. The variables are the payload members each report sends that a
 * template can render as text: the title, the body, and each finding count.
 * The `findings` member is structured (lists of records), which a template
 * hole would render as nothing a reader can use, so it is not declared.
 *
 * The descriptor shape is `@objectstack/service-messaging`'s
 * `NotificationTopicDescriptor`, declared structurally: this package takes no
 * dependency on service-messaging (as `AccessUpgradeNotifier`), and the
 * registry checks each descriptor itself. Registered by `registerStartHooks`
 * on `kernel:ready`.
 */

import { ACCESS_UPGRADE_TOPIC } from './access-upgrade-report.js';
import { UPGRADE_IMPACT_TOPIC } from './upgrade-impact-report.js';
import {
  enUpgradeReportTopicMessages as EN,
  type UpgradeReportTopicMessageId,
} from './translations/upgrade-report-topics.js';

interface TopicText {
  readonly key: string;
  readonly fallback: string;
}

/** The part of service-messaging's `NotificationTopicDescriptor` these topics fill. */
export interface UpgradeReportTopicDescriptor {
  readonly topic: string;
  readonly label: TopicText;
  readonly description: TopicText;
  readonly variables: ReadonlyArray<{ readonly name: string; readonly description: TopicText }>;
}

function text(id: UpgradeReportTopicMessageId): TopicText {
  return { key: `messages.${id}`, fallback: EN[id] };
}

function variable(name: string, id: UpgradeReportTopicMessageId) {
  return { name, description: text(id) };
}

export const UPGRADE_REPORT_NOTIFICATION_TOPICS: readonly UpgradeReportTopicDescriptor[] = [
  {
    topic: ACCESS_UPGRADE_TOPIC,
    label: text('securityAccessUpgradeTopicLabel'),
    description: text('securityAccessUpgradeTopicDescription'),
    variables: [
      variable('title', 'securityUpgradeReportTitleVariable'),
      variable('body', 'securityUpgradeReportBodyVariable'),
      variable('counts.reEnablements', 'securityAccessUpgradeReEnablementsVariable'),
      variable('counts.orphans', 'securityAccessUpgradeOrphansVariable'),
      variable('counts.collisions', 'securityAccessUpgradeCollisionsVariable'),
      variable('counts.brokenReferences', 'securityAccessUpgradeBrokenReferencesVariable'),
      variable('counts.uncoveredDenies', 'securityAccessUpgradeUncoveredDeniesVariable'),
      variable('counts.agentCeilingClamps', 'securityAccessUpgradeAgentCeilingClampsVariable'),
    ],
  },
  {
    topic: UPGRADE_IMPACT_TOPIC,
    label: text('securityUpgradeImpactTopicLabel'),
    description: text('securityUpgradeImpactTopicDescription'),
    variables: [
      variable('title', 'securityUpgradeReportTitleVariable'),
      variable('body', 'securityUpgradeImpactBodyVariable'),
      variable('counts.reEnablements', 'securityUpgradeImpactReEnablementsVariable'),
      variable('counts.orphans', 'securityUpgradeImpactOrphansVariable'),
      variable('counts.sharedActionSwitches', 'securityUpgradeImpactSharedActionSwitchesVariable'),
      variable('counts.shadowedFlows', 'securityUpgradeImpactShadowedFlowsVariable'),
      variable('counts.withheldWebhooks', 'securityUpgradeImpactWithheldWebhooksVariable'),
      variable('counts.overlayOrphans', 'securityUpgradeImpactOverlayOrphansVariable'),
      variable('counts.fieldCollisions', 'securityUpgradeImpactFieldCollisionsVariable'),
      variable('counts.refusedObjectRows', 'securityUpgradeImpactRefusedObjectRowsVariable'),
      variable('counts.relocatedNavContributions', 'securityUpgradeImpactRelocatedNavContributionsVariable'),
      variable('counts.settingOrphans', 'securityUpgradeImpactSettingOrphansVariable'),
    ],
  },
];
