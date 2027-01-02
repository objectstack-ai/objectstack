// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `flow-bare-address-ended`
 * (`protocol-flow-address-advisory.ts`), in every platform locale
 * (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`), under the ladder of
 * `@objectstack/lint/runtime` as the shared-sync notices use it.
 *
 * Their reader is the person who saved, published or installed. Each sentence
 * names the flow whose short address stopped answering, says who is affected,
 * and lists the address that is left for each app's flow. The sentence of a
 * flow that other systems call says that they must be given the new address.
 *
 * `flow` is a label; `addresses` is the list {@link flowAddressList} wrote.
 */

import { renderUserText, userTextLocaleOf } from '@objectstack/lint/runtime';
import type { UserTextEntry, UserTextParams } from '@objectstack/lint/runtime';
import type { PlatformLocaleTag } from '@objectstack/spec/system';

/** The rule id of a flow whose bare address a write ended. Stable across releases. */
export const FLOW_BARE_ADDRESS_ENDED = 'flow-bare-address-ended';

/** The flow takes calls from other systems. */
const CALLED_FROM_OUTSIDE: UserTextEntry = {
  en: (p) =>
    `The short address of the flow "${p.flow}" no longer works, because another app now has a flow with the same name. ` +
    `Other systems call this flow, and their calls fail until they use its full address. Full addresses: ${p.addresses}`,
  'zh-Hans': (p) =>
    `流程“${p.flow}”的短地址已失效，因为另一个应用现在也有同名流程。` +
    `其他系统会调用这个流程，在改用完整地址之前，它们的调用会失败。完整地址：${p.addresses}`,
  'zh-Hant': (p) =>
    `流程「${p.flow}」的短網址已失效，因為另一個應用程式現在也有同名流程。` +
    `其他系統會呼叫這個流程，在改用完整網址之前，它們的呼叫會失敗。完整網址：${p.addresses}`,
  es: (p) =>
    `La dirección corta del flujo "${p.flow}" ya no funciona, porque otra aplicación tiene ahora un flujo con el mismo nombre. ` +
    `Otros sistemas llaman a este flujo y sus llamadas fallarán hasta que usen la dirección completa. Direcciones completas: ${p.addresses}`,
  ar: (p) =>
    `لم يعد العنوان المختصر للتدفق "${p.flow}" يعمل، لأن تطبيقًا آخر لديه الآن تدفق بالاسم نفسه. ` +
    `تستدعي أنظمة أخرى هذا التدفق، وستفشل استدعاءاتها حتى تستخدم عنوانه الكامل. العناوين الكاملة: ${p.addresses}`,
  fr: (p) =>
    `L’adresse courte du flux « ${p.flow} » ne fonctionne plus, car une autre application a désormais un flux du même nom. ` +
    `D’autres systèmes appellent ce flux et leurs appels échoueront tant qu’ils n’utiliseront pas l’adresse complète. Adresses complètes : ${p.addresses}`,
  'pt-BR': (p) =>
    `O endereço curto do fluxo "${p.flow}" não funciona mais, porque outro aplicativo agora tem um fluxo com o mesmo nome. ` +
    `Outros sistemas chamam este fluxo, e as chamadas falharão até que usem o endereço completo. Endereços completos: ${p.addresses}`,
  ru: (p) =>
    `Короткий адрес потока «${p.flow}» больше не работает: в другом приложении теперь есть поток с таким же именем. ` +
    `Этот поток вызывают другие системы, и их вызовы будут завершаться ошибкой, пока они не перейдут на полный адрес. Полные адреса: ${p.addresses}`,
  de: (p) =>
    `Die Kurzadresse des Flows „${p.flow}“ funktioniert nicht mehr, weil eine andere App jetzt einen Flow mit demselben Namen hat. ` +
    `Andere Systeme rufen diesen Flow auf. Ihre Aufrufe schlagen fehl, bis sie die vollständige Adresse verwenden. Vollständige Adressen: ${p.addresses}`,
  ja: (p) =>
    `別のアプリに同じ名前のフローができたため、フロー「${p.flow}」の短いアドレスは使えなくなりました。` +
    `このフローは他のシステムから呼び出されます。完全なアドレスに変更するまで、その呼び出しは失敗します。完全なアドレス: ${p.addresses}`,
  ko: (p) =>
    `다른 앱에 같은 이름의 플로가 생겨서 "${p.flow}" 플로의 짧은 주소가 더 이상 작동하지 않습니다. ` +
    `다른 시스템이 이 플로를 호출하며, 전체 주소를 사용하기 전까지 호출이 실패합니다. 전체 주소: ${p.addresses}`,
};

/** Nothing outside calls the flow; a client may still start it by its address. */
const NOT_CALLED_FROM_OUTSIDE: UserTextEntry = {
  en: (p) =>
    `The short address of the flow "${p.flow}" no longer works, because another app now has a flow with the same name. ` +
    `Full addresses: ${p.addresses}`,
  'zh-Hans': (p) => `流程“${p.flow}”的短地址已失效，因为另一个应用现在也有同名流程。完整地址：${p.addresses}`,
  'zh-Hant': (p) => `流程「${p.flow}」的短網址已失效，因為另一個應用程式現在也有同名流程。完整網址：${p.addresses}`,
  es: (p) =>
    `La dirección corta del flujo "${p.flow}" ya no funciona, porque otra aplicación tiene ahora un flujo con el mismo nombre. ` +
    `Direcciones completas: ${p.addresses}`,
  ar: (p) =>
    `لم يعد العنوان المختصر للتدفق "${p.flow}" يعمل، لأن تطبيقًا آخر لديه الآن تدفق بالاسم نفسه. العناوين الكاملة: ${p.addresses}`,
  fr: (p) =>
    `L’adresse courte du flux « ${p.flow} » ne fonctionne plus, car une autre application a désormais un flux du même nom. ` +
    `Adresses complètes : ${p.addresses}`,
  'pt-BR': (p) =>
    `O endereço curto do fluxo "${p.flow}" não funciona mais, porque outro aplicativo agora tem um fluxo com o mesmo nome. ` +
    `Endereços completos: ${p.addresses}`,
  ru: (p) =>
    `Короткий адрес потока «${p.flow}» больше не работает: в другом приложении теперь есть поток с таким же именем. ` +
    `Полные адреса: ${p.addresses}`,
  de: (p) =>
    `Die Kurzadresse des Flows „${p.flow}“ funktioniert nicht mehr, weil eine andere App jetzt einen Flow mit demselben Namen hat. ` +
    `Vollständige Adressen: ${p.addresses}`,
  ja: (p) =>
    `別のアプリに同じ名前のフローができたため、フロー「${p.flow}」の短いアドレスは使えなくなりました。完全なアドレス: ${p.addresses}`,
  ko: (p) =>
    `다른 앱에 같은 이름의 플로가 생겨서 "${p.flow}" 플로의 짧은 주소가 더 이상 작동하지 않습니다. 전체 주소: ${p.addresses}`,
};

/** Both sentences, by whether other systems call the flow. */
export const FLOW_ADDRESS_USER_TEXT = Object.freeze({ outside: CALLED_FROM_OUTSIDE, inside: NOT_CALLED_FROM_OUTSIDE });

/** The sentence for the request's locale, else the workspace default, else `en`. */
export function flowAddressUserMessage(
  outside: boolean,
  params: UserTextParams,
  locales: readonly (string | null | undefined)[],
): string {
  return renderUserText(outside ? CALLED_FROM_OUTSIDE : NOT_CALLED_FROM_OUTSIDE, params, locales);
}

/** The locale the sentences answer in, so a label is read in the same language. Every entry answers in every locale. */
export function flowAddressUserTextLocale(locales: readonly (string | null | undefined)[]): PlatformLocaleTag {
  return userTextLocaleOf(CALLED_FROM_OUTSIDE, locales);
}

/** How each locale joins an app's name to its address, and one app to the next. */
const LIST: Readonly<Record<PlatformLocaleTag, { to: string; join: string }>> = {
  en: { to: ': ', join: '; ' },
  'zh-Hans': { to: '：', join: '；' },
  'zh-Hant': { to: '：', join: '；' },
  es: { to: ': ', join: '; ' },
  ar: { to: ': ', join: '؛ ' },
  fr: { to: ' : ', join: ' ; ' },
  'pt-BR': { to: ': ', join: '; ' },
  ru: { to: ': ', join: '; ' },
  de: { to: ': ', join: '; ' },
  ja: { to: ': ', join: '、' },
  ko: { to: ': ', join: '; ' },
};

/** The `addresses` param: each app's name with the address of its flow, a dash where none is left. */
export function flowAddressList(holders: ReadonlyArray<{ label: string; address?: string }>, locale: PlatformLocaleTag): string {
  const { to, join } = LIST[locale];
  return holders.map(({ label, address }) => `${label}${to}${address ?? '—'}`).join(join);
}
