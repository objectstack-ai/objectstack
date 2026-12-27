/**
 * The picture the screen watermark repeats over the page: one SVG tile holding
 * two staggered marks, so every second row sits half a step along and no strip
 * of the page is left without one.
 */

/** The mark's two lines, as `ScreenWatermark` composes them. */
export interface ScreenWatermarkLines {
  /** Name and account. */
  who: string;
  /** Local date and time, to the minute. */
  when: string;
}

/** One mark's cell in CSS pixels, and its text size. */
interface MarkSize {
  width: number;
  height: number;
  fontSize: number;
}

const DESKTOP: MarkSize = { width: 310, height: 180, fontSize: 17 };
const PHONE: MarkSize = { width: 240, height: 150, fontSize: 14 };

/** One grey for the light and the dark theme: it reads on white and on near-black alike. */
const INK = 'rgb(115,115,125)';
const INK_OPACITY = 0.26;
const ANGLE = -20;
const LINE_HEIGHT = 1.4;
/** Clear space between two marks of a row, in text sizes. */
const GAP = 1.5;

const FONTS = "Inter, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', system-ui, sans-serif";

/** Scripts whose characters are as wide as they are tall. */
const FULL_WIDTH = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;

/** About how wide the text draws, in text sizes. An image cannot be measured before it is drawn. */
function textWidth(text: string): number {
  let width = 0;
  for (const character of text) width += FULL_WIDTH.test(character) ? 1 : 0.58;
  return width;
}

const XML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Names are typed by people: markup in one is text, and a control character would void the whole image. */
function xmlText(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ' ')
    .replace(/[&<>"']/g, (character) => XML_ESCAPES[character]);
}

/** The tile as an SVG document. */
export function screenWatermarkSvg({ who, when }: ScreenWatermarkLines, phone: boolean): string {
  const base = phone ? PHONE : DESKTOP;
  // A long name or address takes a larger cell of the same shape, so marks
  // never run into each other and the account is never cut.
  const needed = (Math.max(textWidth(who), textWidth(when)) + GAP) * base.fontSize;
  const scale = Math.max(1, needed / base.width);
  const width = Math.round(base.width * scale);
  const rowHeight = Math.round(base.height * scale);
  const height = rowHeight * 2;

  const mark = (x: number, y: number): string =>
    `<g transform="translate(${x} ${y}) rotate(${ANGLE})">`
    + `<text>${xmlText(who)}</text>`
    + `<text y="${base.fontSize * LINE_HEIGHT}">${xmlText(when)}</text></g>`;
  // The second row's mark straddles the left and right edges. Each is drawn a
  // tile above and below as well, for the part its slant carries over an edge.
  const marks = [
    [width / 2, rowHeight / 2],
    [0, rowHeight * 1.5],
    [width, rowHeight * 1.5],
  ].flatMap(([x, y]) => [-height, 0, height].map((shift) => mark(x, y + shift)));

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`
    + `<g fill="${INK}" fill-opacity="${INK_OPACITY}" font-size="${base.fontSize}" font-family="${FONTS}"`
    + ` text-anchor="middle" xml:space="preserve">${marks.join('')}</g></svg>`
  );
}

/** The tile as a CSS image. */
export function screenWatermarkImage(lines: ScreenWatermarkLines, phone: boolean): string {
  // `encodeURIComponent` leaves `'()` alone; inside `url("…")` they are plain characters.
  return `url("data:image/svg+xml,${encodeURIComponent(screenWatermarkSvg(lines, phone))}")`;
}

/** Local date and time to the minute, digits only, so a picture reads the same in every language. */
export function screenWatermarkTime(now: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} `
    + `${two(now.getHours())}:${two(now.getMinutes())}`;
}
