// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Doc } from '@objectstack/spec/system';

/**
 * Studio app overview doc (ADR-0046), registered in this package's manifest so
 * it groups under "Studio" in the `/_console/docs` index.
 *
 * Authored inline rather than as a flat `src/docs/*.md` file because this is a
 * TS-first code package built by tsup, not a user app built by `os build` —
 * `defineStack({ docs })` / manifest `docs[]` is the supported path for those
 * (see `DocSchema` in `@objectstack/spec/system`). The `content` below is plain
 * CommonMark + GFM with no images/MDX, per ADR-0046 §3.4.
 *
 * Principle (from the HotCRM reference docs): document the *invisible*
 * business logic, not what the Studio UI already shows on screen.
 *
 * What the page states is read off the console: a Save writes the item's draft
 * and publishes it in the same act (`publishSavedItem`, `studioSaveBar.tsx`),
 * so nothing here is a private draft; only the AI assistant's drafts wait, on
 * the package Overview's Pending tab (`StudioPackageOverviewPage.tsx`); and a
 * read-only package's changes are held by its paired customization package.
 *
 * `translations` carries per-locale variants (ADR-0046 i18n); the REST layer
 * collapses the doc to the request's `Accept-Language` and serves one body.
 */
export const STUDIO_OVERVIEW_DOC: Doc = {
  name: 'studio_overview',
  label: 'App Studio overview',
  description:
    'Orientation for builders: you edit definitions, a Save is live for everyone at once, and changes to a shipped app are kept beside it.',
  content: `# App Studio overview

> **Editions.** The AI assistant is not part of the open edition. Where this
> page mentions drafts written by the assistant, it applies to editions that
> include one.

App Studio is the builder app: the workbench for an app's objects, fields, views,
flows, permission sets and the rest. Its screens mostly explain themselves.
This page covers the rules they do not show.

## You edit definitions, not a database

Every object, field and view is a definition, and the running app is generated
from those definitions. That is why one change in App Studio reshapes the screens
and the API together.

## A Save is live for everyone at once

There is no private draft and no review step for your own edits.

- **Save publishes.** The change is live for every user as soon as the Save
  lands.
- **Risky saves ask first.** A Save that would remove a published field, or
  change its type, names each change and what it does to existing records
  before anything is written.
- **Two people on the same item.** If someone else published the item after
  you opened it, your Save is not applied over theirs: you are asked to reload
  or to overwrite.
- **The AI assistant's changes wait.** Changes the assistant drafts do not go
  live on their own. They wait on the **Pending** tab of the package's
  **Overview** page until you review and publish them.
- **Revert to last publish is not an undo.** It discards changes that were
  never published. It does not take back a publish.

## A shipped app is read-only; your changes are kept beside it

A package an app shipped cannot be changed directly. When you change something
in it, your version is saved in the app's own customization package and served
in place of the shipped one.

- The shipped version is never altered, so an update to the app keeps your
  changes (see *Installing and upgrading apps* in the Setup manual).
- **Restore package original** deletes your customization of an item, and the
  package's version is served again.

## Moving work to another environment

Nothing you save here reaches another environment. To move it, use **Export**
on the package's **Overview** page and import the file in the other
environment's App Studio.
`,
  translations: {
    zh: {
      label: '应用搭建概览',
      description:
        '面向搭建者的导览：你编辑的是定义，保存会立即对所有人生效，对应用自带内容的改动保存在它旁边。',
      content: `# 应用搭建概览

> **版本说明。** 开源版不包含 AI 助手。本页提到由助手撰写的草稿之处，适用于包含助手的版本。

应用搭建是搭建者应用：用于处理应用的对象、字段、视图、流程、权限集等的工作台。它的界面大多一目了然。
本页介绍界面上看不到的规则。

## 你编辑的是定义，不是数据库

每个对象、字段和视图都是一份定义，运行中的应用由这些定义生成。
所以在应用搭建中的一处改动，会同时改变界面和 API。

## 保存会立即对所有人生效

没有私有草稿，你自己的编辑也没有审核步骤。

- **保存即发布。** 保存一完成，改动就对所有用户生效。
- **有风险的保存会先询问。** 如果某次保存会删除已发布的字段或更改其类型，在写入任何内容之前，会逐条指出每项改动及其对现有记录的影响。
- **两个人编辑同一个条目。** 如果在你打开该条目之后，别人发布了它，你的保存不会覆盖他们的：系统会询问你是重新加载还是覆盖。
- **AI 助手的改动需要等待。** 助手起草的改动不会自行生效。它们会在软件包的**概览**页面的**待发布**标签页上等待，直到你审阅并发布。
- **还原到上次发布不是撤销。** 它会丢弃从未发布的改动，不会撤回已经发布的内容。

## 应用自带的内容是只读的；你的改动保存在它旁边

应用自带的软件包不能被直接修改。当你改动其中的内容时，你的版本会保存在该应用自己的定制包中，并取代自带的版本提供服务。

- 自带的版本从不被改动，因此应用的更新会保留你的改动
  （见系统设置手册中的《安装与升级应用》）。
- **恢复软件包原版**会删除你对某个条目的定制，重新提供软件包的版本。

## 把工作迁移到另一个环境

你在这里保存的内容不会到达其他环境。要迁移它，请使用软件包**概览**页面上的**导出**，并在另一个环境的应用搭建中导入该文件。
`,
    },
  },
};
