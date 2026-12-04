// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Doc } from '@objectstack/spec/system';

/**
 * Setup manual, "Installing and upgrading apps" (ADR-0046): what an install
 * adds, what an update keeps and asks to confirm, why no earlier version can
 * be put back, and what uninstall, disable and delete leave behind.
 *
 * Same authoring rule as `setup-overview.doc.ts`. Read off the console's
 * marketplace pages (`ui/packages/app-shell/src/console/marketplace/`) and
 * their strings, the control-plane address rule in
 * `@objectstack/cloud-connection` (`cloud-url.ts`), and the marketplace menu
 * entry (`marketplace-ui.ts`). The edition differences sit at the top of the
 * page. `manual-claims-docs.test.ts` pins the menu paths.
 */
export const SETUP_INSTALL_UPGRADE_DOC: Doc = {
  name: 'setup_install_upgrade',
  label: 'Installing and upgrading apps',
  description:
    'What an install adds, what an update keeps and changes, why there is no going back to an earlier version, and what uninstall leaves behind.',
  order: 3,
  content: `# Installing and upgrading apps

> **Editions.** The app catalog is served by a cloud control plane.
> **Open edition:** a runtime browses the public catalog unless its operator
> points \`OS_CLOUD_URL\` elsewhere. **Enterprise, self-hosted:** the deployment
> template starts with \`OS_CLOUD_URL=off\`. Setup then has no **Browse
> Marketplace** entry and the marketplace page reads **App Marketplace is
> turned off**; an operator turns it on by pointing \`OS_CLOUD_URL\` at a control
> plane and restarting. **ObjectOS Cloud:** the control plane carries out
> installs and updates, and code plugins cannot be installed on a hosted
> environment.

## Installing

Find apps in **Setup → Apps & AI → Browse Marketplace**. What is installed is
listed in **Setup → Apps & AI → Installed Apps**. Only organization owners and
admins can install.

- **An app can ask for more than objects.** Some suggest granting one of their
  permission sets to all signed-in users (the Everyone position). Nothing is
  granted until you accept, and you can revoke it later.
- **Sample records are real records.** They load so you can see the app
  working. Clear them when you start using the app for real. Clearing deletes
  only the sample records, never records people added. Installing again does
  not bring cleared sample records back; **Re-seed sample data** does.
- **Install mode, where the app offers a choice.** *Managed* keeps the package
  in charge: it receives upgrades and its items are not edited here.
  *Unmanaged copy* copies it once as your own metadata: every item is
  editable, and the copy receives no upgrade.
- **An app can change objects that already exist.** The install dialog lists
  them. Platform objects are shared by every app, so a change to one can
  affect sign-in, user profiles and other apps.

## Upgrading

An installed app shows **Update available** when the catalog lists a higher
version.

- **Your customizations are kept.** An update replaces only the package's own
  metadata. Changes you made to the app are saved in its customization
  package and stay as they are.
- **Changes to fields that hold data must be confirmed.** The update dialog
  lists each one, with the number of records holding a value where it could
  be counted:
  - *A field is removed and another added, with no rename declared.* The new
    field starts empty, and the existing values stay in a column nothing
    reads.
  - *A field changes type.* The existing values stay as stored and are not
    converted.
  - *A field changes to a type that stores no column.* The existing values are
    no longer read.
- **Changes to access must be confirmed too**, when an update changes what
  access choices made in this environment cover.
- **A major version** (the first number changes) may include breaking changes;
  the dialog says so and links the release notes.

## There is no going back to an earlier version

An update is only ever offered to a higher version, and nothing in the product
puts an earlier version of an app back. What you can undo is your own work:

- **Restore package original** on an item you customized deletes your
  customization, and the package's version is served again.
- An item's **History** in App Studio can roll that item back to an earlier
  version of your customization.

So read the confirmation list before you accept an update.

## Removing an app

- **Uninstall** takes the app out of service at once, together with its
  permission sets and the grants of them. Records stored in its objects stay
  in the database.
- **Disable**, in Installed Apps, takes the package out of service for every
  user until it is enabled again. No records are deleted. It is refused while
  an active validation rule reads a field the package adds.
- **Delete package** asks what happens to the records: keep them, or delete
  the tables with every record in them. It cannot be undone.
`,
};
