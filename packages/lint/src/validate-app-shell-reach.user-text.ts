// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentence of `validate-app-shell-reach.ts`'s
 * `app-navigation-empty` advisory, in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`). The finding mechanism
 * and the locale ladder are `finding-user-text.ts`'s; this file is the rule's
 * own half of it, kept beside the rule so its wording and its translations
 * change together (ruling record 7667830637, option A, under ruling record
 * 6819749037).
 *
 * Who reads it: the person who published an app in Studio, in their own
 * language, once the publish door composes
 * `RuntimeAuthoringIssueSchema.userMessage` from it and the console's advisory
 * toast shows that sentence alone. So it says what the empty menu does and the
 * changes that fix it, in the console's own words for that state (the app
 * root's empty-menu screen: menu, App Studio, Design mode, as the console's
 * locale packs spell them); no rule id and no code. The developer-facing
 * detail stays in the finding's `message`, `hint` and `os explain` entry.
 *
 * The rule's other two ids (`object-unreachable-from-navigation`,
 * `object-without-view`) run on `os validate` / `lint` / `build` only, never at
 * the publish door, so they have no sentence.
 *
 * The entry reads the `userTextParams` its finding carries, set at the push
 * site in `validateAppNavigationPresent`:
 *
 * | rule id | params |
 * |---|---|
 * | `app-navigation-empty` | `app` (the app's stored label, else its API name) |
 *
 * `finding-user-text.app-shell.test.ts` renders the entry from the rule's real
 * finding in every platform locale.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { APP_NAVIGATION_EMPTY } from './validate-app-shell-reach.js';

export const APP_SHELL_REACH_USER_TEXT: UserTextCatalog = Object.freeze({
  [APP_NAVIGATION_EMPTY]: {
    en: (p) =>
      `The menu of the app "${p.app}" is still empty, so people who open the app find nothing in it to use. ` +
      `Create objects for this app in App Studio and they join its menu, or add entries in Design mode. ` +
      `If you no longer need the app, you can delete it.`,
    'zh-Hans': (p) =>
      `应用“${p.app}”的菜单还是空的，打开这个应用的人在里面找不到任何可用的内容。在应用搭建里为这个应用新建对象，` +
      `它们会自动加入菜单；也可以在设计模式里添加菜单项。如果不再需要这个应用，可以将其删除。`,
    'zh-Hant': (p) =>
      `應用「${p.app}」的選單還是空的，開啟這個應用的人在裡面找不到任何可用的內容。在應用搭建裡為這個應用新建物件，` +
      `它們會自動加入選單；也可以在設計模式裡新增選單項目。如果不再需要這個應用，可以將其刪除。`,
    es: (p) =>
      `El menú de la aplicación "${p.app}" todavía está vacío, así que quien la abre no encuentra nada que usar. ` +
      `Crea objetos para esta aplicación en App Studio y se añadirán a su menú, o añade entradas en «Modo de diseño». ` +
      `Si ya no necesitas la aplicación, puedes eliminarla.`,
    ar: (p) =>
      `قائمة التطبيق "${p.app}" فارغة حتى الآن، لذا لا يجد من يفتح التطبيق أي شيء يمكنه استخدامه. ` +
      `أنشئ كائنات لهذا التطبيق في App Studio وستنضم إلى قائمته، أو أضف عناصر في «وضع التصميم». ` +
      `إذا لم تعد بحاجة إلى التطبيق، يمكنك حذفه.`,
    fr: (p) =>
      `Le menu de l’application « ${p.app} » est encore vide : les personnes qui l’ouvrent n’y trouvent rien ` +
      `à utiliser. Créez des objets pour cette application dans App Studio : ils rejoignent son menu. Vous pouvez ` +
      `aussi ajouter des entrées dans « Mode conception ». Si vous n’avez plus besoin de l’application, vous pouvez ` +
      `la supprimer.`,
    'pt-BR': (p) =>
      `O menu do aplicativo "${p.app}" ainda está vazio, então quem abre o aplicativo não encontra nada para usar. ` +
      `Crie objetos para este aplicativo no App Studio e eles entram no menu, ou adicione itens em “Modo de design”. ` +
      `Se você não precisa mais do aplicativo, pode excluí-lo.`,
    ru: (p) =>
      `Меню приложения «${p.app}» пока пустое, поэтому тот, кто открывает приложение, не находит в нём ничего ` +
      `полезного. Создайте объекты для этого приложения в App Studio — они появятся в меню. Пункты можно добавить ` +
      `и в «Режиме дизайна». Если приложение больше не нужно, его можно удалить.`,
    de: (p) =>
      `Das Menü der App „${p.app}“ ist noch leer, daher finden Personen, die die App öffnen, darin nichts, was sie ` +
      `nutzen können. Legen Sie in App Studio Objekte für diese App an; sie erscheinen automatisch im Menü. Einträge ` +
      `lassen sich auch unter „Designmodus“ hinzufügen. Wenn Sie die App nicht mehr benötigen, können Sie sie löschen.`,
    ja: (p) =>
      `アプリ「${p.app}」のメニューはまだ空のため、アプリを開いた人は使えるものを何も見つけられません。` +
      `App Studio でこのアプリのオブジェクトを作成すると、メニューに自動で追加されます。「デザインモード」で` +
      `項目を追加することもできます。アプリが不要になった場合は削除できます。`,
    ko: (p) =>
      `앱 "${p.app}"의 메뉴가 아직 비어 있어 앱을 여는 사람은 사용할 수 있는 항목을 찾을 수 없습니다. ` +
      `App Studio에서 이 앱의 개체를 만들면 메뉴에 자동으로 추가됩니다. 디자인 모드에서 항목을 추가할 수도 ` +
      `있습니다. 앱이 더 이상 필요하지 않으면 삭제할 수 있습니다.`,
  },
});
