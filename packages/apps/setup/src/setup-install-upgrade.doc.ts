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
  translations: {
    zh: {
      label: '安装与升级应用',
      description:
        '安装会增加什么，更新会保留什么、改变什么，为什么无法回到更早的版本，以及卸载会留下什么。',
      content: `# 安装与升级应用

> **版本说明。** 应用目录由云端控制面提供。
> **开源版：** 运行时浏览公共目录，除非其运维人员把 \`OS_CLOUD_URL\` 指向别处。
> **企业版，自托管：** 部署模板以 \`OS_CLOUD_URL=off\` 启动。此时系统设置中没有**浏览应用市场**入口，应用市场页面显示**应用市场已关闭**；运维人员把 \`OS_CLOUD_URL\` 指向某个控制面并重启，即可将其开启。
> **ObjectOS Cloud：** 由控制面执行安装和更新，托管环境上不能安装代码插件。

## 安装

在**系统设置 → 应用与 AI → 浏览应用市场**中查找应用。
已安装的内容列在**系统设置 → 应用与 AI → 已安装应用**中。
只有组织所有者和管理员可以安装。

- **应用要求的可以不止对象。** 有些应用建议把它们的某个权限集授予所有已登录用户（全体成员岗位，即 Everyone）。
  在你接受之前不会授予任何权限，之后你也可以撤销。
- **示例记录是真实的记录。** 加载它们是为了让你看到应用在运行。开始正式使用应用时请清除它们。
  清除只会删除示例记录，绝不会删除人们添加的记录。
  再次安装不会把已清除的示例记录带回来；**重新加载示例数据**才会。
- **安装方式，在应用提供选择的情况下。** *托管*让软件包保持权威：它接收升级，其中的条目不在此处编辑。
  *非托管副本*把它一次性复制为你自己的元数据：每个条目都可编辑，副本不再接收升级。
- **应用可以改动已经存在的对象。** 安装对话框会列出它们。
  平台对象由所有应用共用，因此对其中一个的改动可能影响登录、用户资料和其他应用。

## 升级

当目录中列出更高的版本时，已安装的应用会显示**有可用更新**。

- **你的定制会被保留。** 更新只替换软件包自己的元数据。你对应用所做的改动保存在它的定制包中，保持原样。
- **对存有数据的字段的改动必须确认。** 更新对话框会逐条列出，并在能统计时给出持有值的记录数：
  - *删除了一个字段并新增了另一个，且没有声明重命名。* 新字段从空开始，原有的值留在一个没有任何东西读取的列中。
  - *字段更改了类型。* 原有的值按存储时的样子保留，不会被转换。
  - *字段更改为不存储列的类型。* 原有的值不再被读取。
- **对访问权限的改动也必须确认**，当更新改变了在此环境中所做的访问选择所覆盖的范围时。
- **主版本**（第一位数字变化）可能包含破坏性变更；对话框会说明这一点，并链接到发布说明。

## 无法回到更早的版本

更新只会提供给更高的版本，产品中没有任何功能能把应用恢复到更早的版本。你能撤销的是你自己的工作：

- 对你定制过的条目使用**恢复软件包原版**，会删除你的定制，重新提供软件包的版本。
- 在应用搭建中，条目的**历史**可以把该条目回滚到你定制的更早版本。

所以，在接受更新之前，请先阅读确认清单。

## 移除应用

- **卸载**会立即让应用停止服务，连同它的权限集以及这些权限集的授权。存放在其对象中的记录仍保留在数据库里。
- 在已安装应用中**禁用**，会让软件包对所有用户停止服务，直到重新启用。不会删除任何记录。
  如果某条处于启用状态的验证规则读取了该软件包新增的字段，禁用会被拒绝。
- **删除软件包**会询问如何处理记录：保留它们，或者删除这些表及其中的所有记录。此操作无法撤销。
`,
    },
  },
};
