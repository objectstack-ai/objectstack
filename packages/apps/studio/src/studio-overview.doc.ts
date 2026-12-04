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
  // zh below is still the text from before this page was corrected: the
  // translation of the corrected English is pending.
  translations: {
    zh: {
      label: 'Studio 概览',
      description: '搭建者入门:元数据优先模型、覆盖层优先级、发布与部署。',
      content: `# Studio 概览

Studio 是搭建者应用——塑造平台*元数据*的工作台:对象、字段、视图、流程、智能体等。
它的大多数界面一目了然;本页讲的是那条界面上看不见、却支配你在这里一切操作的规则。
完整参考见 <https://objectstack.ai>。

## 元数据优先

在 Studio 里你编辑的不是运行中的数据库,而是*定义*。每个对象、字段、视图都是一条
元数据记录,运行的应用由这些元数据生成。这就是为什么 Studio 里的一处改动能同时重塑
UI 和 API:你改的是模型,而不是修补某个界面。

## 编辑即覆盖层(看不见的规则)

你的改动不会原地修改某个包发布的元数据。Studio 在基础定义之上写一层**覆盖层**,
运行时按优先级解析两者:未发布的**草稿**在你编辑时对你生效,已发布的**租户覆盖层**
优先于包的基线,包基线则是兜底(ADR-0005、ADR-0033)。实际后果:基础定义永不被
销毁,所以覆盖层总能回退以恢复原样——而一个"改不动"的字段,通常是被更高优先级的
层遮住了。

## 发布与部署

草稿只对你自己可见,直到你**发布**它,把覆盖层提升给整个租户看到。在环境之间搬运
改动(例如开发 → 生产)是单独的**部署**步骤,不是发布的自动副作用——把两者分开,
才能让你在一个环境里安全搭建、再上线。

草稿、覆盖层与部署的细节见 <https://objectstack.ai>。
`,
    },
  },
};
