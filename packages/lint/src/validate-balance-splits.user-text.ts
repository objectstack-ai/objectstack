// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The user-facing sentences of `validate-balance-splits.ts`'s advisory, in
 * every platform locale (`PLATFORM_LOCALE_TAGS`, `@objectstack/spec/system`).
 * The mechanism and the locale ladder are `finding-user-text.ts`'s.
 *
 * Who reads them: the person who saved a dashboard, report, view, object or
 * page in Studio. Each says what the chart will show and what to change.
 *
 * Params: `fault` (`no-bucket-size` · `date-twice` · `two-dates`), `item` (the
 * widget, report, block, list view or page chart), `measure` and `date`, and
 * for two columns `otherDate`, for two balances `otherMeasure` too. Each name is
 * the stored label, else the API name.
 */

import type { UserTextCatalog } from './finding-user-text.js';
import { BALANCE_MEASURE_SPLIT_REFUSED } from './validate-balance-splits.js';

type Params = Readonly<Record<string, string>>;
type Say = (p: Params) => string;

/** One locale's three sentences, chosen by the finding's `fault`. */
const say = (bare: Say, twice: Say, two: Say): Say => (p) => (p.fault === 'two-dates' ? two : p.fault === 'date-twice' ? twice : bare)(p);

export const BALANCE_SPLITS_USER_TEXT: UserTextCatalog = Object.freeze({
  [BALANCE_MEASURE_SPLIT_REFUSED]: {
    en: say(
      (p) => `"${p.item}" will show an error: the balance "${p.measure}" is grouped by single dates of "${p.date}". Group that date by day, week, month, quarter or year, or remove it.`,
      (p) => `"${p.item}" will show an error: the balance "${p.measure}" is grouped by one date twice, as "${p.date}" and "${p.otherDate}". Keep one of them.`,
      (p) => `"${p.item}" will show an error: the balances "${p.measure}" and "${p.otherMeasure}" are taken on two dates, "${p.date}" and "${p.otherDate}", and it is grouped by both. Put the two balances in two charts.`,
    ),
    'zh-Hans': say(
      (p) => `“${p.item}”打开时会报错：余额“${p.measure}”按“${p.date}”的单个日期分组。请把该日期改为按日、周、月、季度或年分组，或将其移除。`,
      (p) => `“${p.item}”打开时会报错：余额“${p.measure}”按同一个日期分组了两次，即“${p.date}”和“${p.otherDate}”。请只保留其中一个。`,
      (p) => `“${p.item}”打开时会报错：余额“${p.measure}”和“${p.otherMeasure}”分别取自两个日期“${p.date}”和“${p.otherDate}”，而这里同时按两者分组。请把这两个余额放到两个图表中。`,
    ),
    'zh-Hant': say(
      (p) => `「${p.item}」開啟時會出錯：餘額「${p.measure}」按「${p.date}」的單一日期分組。請把該日期改為按日、週、月、季或年分組，或將其移除。`,
      (p) => `「${p.item}」開啟時會出錯：餘額「${p.measure}」按同一個日期分組了兩次，即「${p.date}」和「${p.otherDate}」。請只保留其中一個。`,
      (p) => `「${p.item}」開啟時會出錯：餘額「${p.measure}」和「${p.otherMeasure}」分別取自兩個日期「${p.date}」和「${p.otherDate}」，而這裡同時按兩者分組。請把這兩個餘額放到兩個圖表中。`,
    ),
    es: say(
      (p) => `"${p.item}" mostrará un error: el saldo "${p.measure}" está agrupado por fechas sueltas de "${p.date}". Agrupe esa fecha por día, semana, mes, trimestre o año, o quítela.`,
      (p) => `"${p.item}" mostrará un error: el saldo "${p.measure}" está agrupado dos veces por la misma fecha, como "${p.date}" y "${p.otherDate}". Conserve solo una.`,
      (p) => `"${p.item}" mostrará un error: los saldos "${p.measure}" y "${p.otherMeasure}" se toman en dos fechas, "${p.date}" y "${p.otherDate}", y está agrupado por ambas. Ponga los dos saldos en dos gráficos.`,
    ),
    ar: say(
      (p) => `سيعرض "${p.item}" خطأً: الرصيد "${p.measure}" مجمَّع حسب التواريخ المفردة في "${p.date}". اجعل التجميع حسب اليوم أو الأسبوع أو الشهر أو الربع أو السنة، أو أزل هذا التاريخ.`,
      (p) => `سيعرض "${p.item}" خطأً: الرصيد "${p.measure}" مجمَّع حسب التاريخ نفسه مرتين، "${p.date}" و"${p.otherDate}". أبقِ واحدًا منهما فقط.`,
      (p) => `سيعرض "${p.item}" خطأً: الرصيدان "${p.measure}" و"${p.otherMeasure}" محسوبان على تاريخين، "${p.date}" و"${p.otherDate}"، والتجميع يتم حسب كليهما. ضع الرصيدين في مخططين منفصلين.`,
    ),
    fr: say(
      (p) => `« ${p.item} » affichera une erreur : le solde « ${p.measure} » est regroupé par dates isolées de « ${p.date} ». Regroupez cette date par jour, semaine, mois, trimestre ou année, ou retirez-la.`,
      (p) => `« ${p.item} » affichera une erreur : le solde « ${p.measure} » est regroupé deux fois par la même date, « ${p.date} » et « ${p.otherDate} ». N’en gardez qu’une.`,
      (p) => `« ${p.item} » affichera une erreur : les soldes « ${p.measure} » et « ${p.otherMeasure} » sont pris à deux dates, « ${p.date} » et « ${p.otherDate} », et le regroupement porte sur les deux. Placez les deux soldes dans deux graphiques.`,
    ),
    'pt-BR': say(
      (p) => `"${p.item}" mostrará um erro: o saldo "${p.measure}" está agrupado por datas avulsas de "${p.date}". Agrupe essa data por dia, semana, mês, trimestre ou ano, ou remova-a.`,
      (p) => `"${p.item}" mostrará um erro: o saldo "${p.measure}" está agrupado duas vezes pela mesma data, como "${p.date}" e "${p.otherDate}". Mantenha apenas uma delas.`,
      (p) => `"${p.item}" mostrará um erro: os saldos "${p.measure}" e "${p.otherMeasure}" são apurados em duas datas, "${p.date}" e "${p.otherDate}", e o agrupamento usa as duas. Coloque os dois saldos em dois gráficos.`,
    ),
    ru: say(
      (p) => `«${p.item}» покажет ошибку: остаток «${p.measure}» сгруппирован по отдельным датам «${p.date}». Сгруппируйте эту дату по дням, неделям, месяцам, кварталам или годам либо уберите её.`,
      (p) => `«${p.item}» покажет ошибку: остаток «${p.measure}» дважды сгруппирован по одной и той же дате, «${p.date}» и «${p.otherDate}». Оставьте только одну из них.`,
      (p) => `«${p.item}» покажет ошибку: остатки «${p.measure}» и «${p.otherMeasure}» берутся на две даты, «${p.date}» и «${p.otherDate}», а группировка идёт по обеим. Разместите эти два остатка на двух диаграммах.`,
    ),
    de: say(
      (p) => `„${p.item}“ wird einen Fehler anzeigen: Der Saldo „${p.measure}“ ist nach einzelnen Datumswerten von „${p.date}“ gruppiert. Gruppieren Sie dieses Datum nach Tag, Woche, Monat, Quartal oder Jahr, oder entfernen Sie es.`,
      (p) => `„${p.item}“ wird einen Fehler anzeigen: Der Saldo „${p.measure}“ ist zweimal nach demselben Datum gruppiert, als „${p.date}“ und „${p.otherDate}“. Behalten Sie nur eines davon.`,
      (p) => `„${p.item}“ wird einen Fehler anzeigen: Die Salden „${p.measure}“ und „${p.otherMeasure}“ beziehen sich auf zwei Datumsangaben, „${p.date}“ und „${p.otherDate}“, und gruppiert wird nach beiden. Legen Sie die beiden Salden in zwei Diagramme.`,
    ),
    ja: say(
      (p) => `「${p.item}」はエラーになります。残高「${p.measure}」が「${p.date}」の個々の日付でグループ化されています。この日付を日、週、月、四半期、年のいずれかの単位でグループ化するか、外してください。`,
      (p) => `「${p.item}」はエラーになります。残高「${p.measure}」が同じ日付「${p.date}」と「${p.otherDate}」で二重にグループ化されています。どちらか一方だけを残してください。`,
      (p) => `「${p.item}」はエラーになります。残高「${p.measure}」と「${p.otherMeasure}」は二つの日付「${p.date}」と「${p.otherDate}」を基準としており、その両方でグループ化されています。二つの残高を別々のグラフに分けてください。`,
    ),
    ko: say(
      (p) => `"${p.item}"에 오류가 표시됩니다. 잔액 "${p.measure}"이(가) "${p.date}"의 개별 날짜로 그룹화되어 있습니다. 이 날짜를 일, 주, 월, 분기 또는 연도 단위로 그룹화하거나 제거하세요.`,
      (p) => `"${p.item}"에 오류가 표시됩니다. 잔액 "${p.measure}"이(가) 같은 날짜인 "${p.date}"와(과) "${p.otherDate}"로 두 번 그룹화되어 있습니다. 하나만 남기세요.`,
      (p) => `"${p.item}"에 오류가 표시됩니다. 잔액 "${p.measure}"와(과) "${p.otherMeasure}"은(는) 두 날짜 "${p.date}"와(과) "${p.otherDate}"를 각각 기준으로 하는데 두 날짜 모두로 그룹화되어 있습니다. 두 잔액을 두 차트로 나누세요.`,
    ),
  },
});
