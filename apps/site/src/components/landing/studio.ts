// The code shown in the home page's live editor (docs/design/site/LandingStudio.dc.html).
// Used by the server render and by the client script, so both show the same lines.

export type Tab = 'counter' | 'clock' | 'chart';

export const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'counter', label: 'Counter' },
  { id: 'clock', label: 'Clock' },
  { id: 'chart', label: 'Chart' },
];

/** The default label of each example's "Label" prop. */
export const LABELS: Readonly<Record<Tab, string>> = {
  counter: 'Coffees today',
  clock: 'Lisbon',
  chart: 'Signups',
};

/** Each tab's own prop, shown in line 1 of the code next to the label. */
export const PROP_NAME: Readonly<Record<Tab, string>> = {
  counter: 'step',
  clock: 'seconds',
  chart: 'bars',
};

export const ACCENTS: readonly { name: string; color: string }[] = [
  { name: 'Lime', color: 'var(--lime)' },
  { name: 'Blue', color: 'var(--sky)' },
  { name: 'Violet', color: 'var(--violet)' },
];

/** Bar heights in percent; the chart shows the first `bars` of them. */
export const BAR_HEIGHTS: readonly number[] = [40, 65, 30, 80, 55, 45, 90, 60, 35, 70, 50, 85];

export type Kind = 'keyword' | 'string' | 'function' | 'number' | 'comment' | 'text';
export interface Segment {
  t: string;
  k: Kind;
}

const K = (t: string): Segment => ({ t, k: 'keyword' });
const S = (t: string): Segment => ({ t, k: 'string' });
const F = (t: string): Segment => ({ t, k: 'function' });
const N = (t: string): Segment => ({ t, k: 'number' });
const T = (t: string): Segment => ({ t, k: 'text' });

/** Lines 2 onwards of each example. Line 1 is `liveLine`. */
export const CODE: Readonly<Record<Tab, Segment[][]>> = {
  counter: [
    [K('const'), T(' { label, step } = dash.props;')],
    [
      K('let'),
      T(' n = ('),
      K('await'),
      T(' dash.storage.'),
      F('get'),
      T('('),
      S("'n'"),
      T(')) ?? '),
      N('0'),
      T(';'),
    ],
    [T(' ')],
    [T('plus.onclick = () => '), F('save'), T('(n + step);')],
    [T('minus.onclick = () => '), F('save'), T('(n - step);')],
    [T(' ')],
    [K('function'), T(' '), F('save'), T('(v) {')],
    [T('  out.textContent = n = v;')],
    [T('  dash.storage.'), F('set'), T('('), S("'n'"), T(', n);')],
    [T('}')],
  ],
  clock: [
    [K('const'), T(' { label, seconds } = dash.props;')],
    [T(' ')],
    [K('function'), T(' '), F('tick'), T('() {')],
    [
      T('  '),
      K('const'),
      T(' t = '),
      K('new'),
      T(' '),
      F('Date'),
      T('().'),
      F('toLocaleTimeString'),
      T('('),
      S("'en-GB'"),
      T(');'),
    ],
    [
      T('  out.textContent = seconds ? t : t.'),
      F('slice'),
      T('('),
      N('0'),
      T(', '),
      N('5'),
      T(');'),
    ],
    [T('}')],
    [T(' ')],
    [F('setInterval'), T('(tick, '), N('1000'), T(');')],
    [F('tick'), T('();')],
  ],
  chart: [
    [K('const'), T(' { bars } = dash.props;')],
    [T(' ')],
    [K('async function'), T(' '), F('load'), T('() {')],
    [T('  '), K('const'), T(' res = '), K('await'), T(' dash.'), F('fetch'), T('(')],
    [T('    '), S("'https://api.example.com/signups?days='"), T(' + bars')],
    [T('  );')],
    [T('  '), F('draw'), T('('), K('await'), T(' res.'), F('json'), T('());')],
    [T('}')],
    [T(' ')],
    [T('dash.'), F('refresh'), T('('), N('60'), T(', load);')],
    [T('dash.'), F('onResize'), T('(load);')],
  ],
};

/** Line 1: the props this canvas passes, which change as the visitor edits them. */
export function liveLine(tab: Tab, label: string, value: string | number | boolean): Segment[] {
  return [
    { t: '// label: ', k: 'comment' },
    S(`"${label}"`),
    { t: ` · ${PROP_NAME[tab]}: `, k: 'comment' },
    S(String(value)),
  ];
}

/** HH:MM or HH:MM:SS in 24-hour time. */
export function clockText(d: Date, seconds: boolean): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return seconds ? `${hm}:${two(d.getSeconds())}` : hm;
}

/** Width of one bar when `bars` are shown, as CSS. */
export function barWidth(bars: number): string {
  return `calc(${(100 / bars).toFixed(3)}% - 4px)`;
}
