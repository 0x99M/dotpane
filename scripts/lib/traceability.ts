// TEST-PLAN §4.5 rules, as pure functions over document text (unit-tested in traceability.test.ts).

export type Layer = string;

export interface Catalogue {
  cases: Map<string, Layer>;
  duplicates: string[];
}

export interface TraceInput {
  prd: string;
  tdd: string;
  plan: string;
  /** Concatenated text of all test files (for rule 6). */
  testSources: string;
  /** Areas whose cases must already exist as tests (rule 6), e.g. ['NG']. */
  implementedAreas: readonly string[];
  /** docs/SITE.md; its §6 SITE-* requirements need rows too (rule 1). */
  site?: string;
}

export interface TraceResult {
  errors: string[];
  warnings: string[];
  stats: { cases: number; securityCases: number; fr: number; sec: number };
}

const TC = /TC-[A-Z0-9]+-\d{3}/g;
const FR_LAYERS = new Set(['int', 'sec-int', 'e2e', 'sec-e2e']);

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) return '';
  const to = text.indexOf(end, from + start.length);
  return text.slice(from + start.length, to < 0 ? undefined : to);
}

export function frIds(prd: string): string[] {
  return [...new Set(prd.match(/FR-\d\d\.\d+/g) ?? [])].sort();
}

export function secIds(tdd: string): string[] {
  const section = between(tdd, '## 11.', '## 12.');
  return [...new Set(section.match(/SEC-\d\d/g) ?? [])].sort();
}

/** Every table row in §3 that starts with a case id. The layer is the second-to-last column. */
export function parseCatalogue(plan: string): Catalogue {
  const section = between(plan, '## 3. Test case catalogue', '## 4. Traceability');
  const cases = new Map<string, Layer>();
  const duplicates: string[] = [];
  for (const line of section.split('\n')) {
    const id = /^\| (TC-[A-Z0-9]+-\d{3}) \|/.exec(line)?.[1];
    if (id === undefined) continue;
    const cols = line
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.trim());
    if (cases.has(id)) duplicates.push(id);
    cases.set(id, cols.at(-2) ?? '');
  }
  return { cases, duplicates };
}

/** "TC-X-001–TC-X-003, TC-Y-010" → ids, ranges expanded. */
export function expandIds(cell: string): string[] {
  const out: string[] = [];
  const rest = cell.replace(
    /(TC-[A-Z0-9]+-)(\d{3})–\1(\d{3})/g,
    (_m, prefix: string, a: string, b: string) => {
      for (let i = Number(a); i <= Number(b); i += 1)
        out.push(`${prefix}${String(i).padStart(3, '0')}`);
      return '';
    },
  );
  return [...out, ...(rest.match(TC) ?? [])];
}

/** The public site's requirements: SITE-01, SITE-02, ... in docs/SITE.md §6. */
export function siteIds(site: string): string[] {
  const section = between(site, '## 6. Requirements', '## 7.');
  return [...new Set(section.match(/SITE-\d\d(?!\d)/g) ?? [])].sort();
}

export function parseTrace(plan: string): Map<string, string[]> {
  const section = between(plan, '## 4. Traceability', '\n## 5.');
  const rows = new Map<string, string[]>();
  for (const line of section.split('\n')) {
    const m = /^\| ((?:FR|SEC|NFR|SITE)-[\d.]+) \| (.*) \|$/.exec(line);
    if (m?.[1] !== undefined) rows.set(m[1], expandIds(m[2] ?? ''));
  }
  return rows;
}

export function checkTraceability(input: TraceInput): TraceResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const frs = frIds(input.prd);
  const secs = secIds(input.tdd);
  const { cases, duplicates } = parseCatalogue(input.plan);
  const rows = parseTrace(input.plan);

  if (frs.length === 0) errors.push('No FR-* ids found in PRD (parser broken?)');
  if (secs.length === 0) errors.push('No SEC-* ids found in TDD §11 (parser broken?)');
  if (cases.size === 0) errors.push('No test cases found in TEST-PLAN §3 (parser broken?)');
  for (const id of duplicates) errors.push(`Rule 5: ${id} is defined more than once in §3`);

  const sites = input.site === undefined ? [] : siteIds(input.site);
  if (input.site !== undefined && sites.length === 0)
    errors.push('No SITE-* ids found in SITE.md §6 (parser broken?)');
  for (const id of [...frs, ...secs, ...sites]) {
    if ((rows.get(id) ?? []).length === 0) errors.push(`Rule 1: ${id} has no test cases in §4`);
  }
  for (const [req, ids] of rows) {
    for (const id of ids)
      if (!cases.has(id)) errors.push(`Rule 2: ${req} references undefined ${id}`);
  }
  for (const id of secs) {
    const ok = (rows.get(id) ?? []).some((t) => (cases.get(t) ?? '').startsWith('sec-'));
    if (!ok) errors.push(`Rule 3: ${id} has no security-layer case`);
  }
  for (const id of frs) {
    const ok = (rows.get(id) ?? []).some((t) => FR_LAYERS.has(cases.get(t) ?? ''));
    if (!ok) errors.push(`Rule 4: ${id} has no int/sec-int/e2e/sec-e2e case`);
  }

  const referenced = new Set([...rows.values()].flat());
  const unreferenced = [...cases.keys()].filter((id) => !referenced.has(id));
  if (unreferenced.length > 0)
    warnings.push(`Rule 5: not referenced in §4: ${unreferenced.join(' ')}`);

  const inTests = new Set(input.testSources.match(TC) ?? []);
  for (const area of input.implementedAreas) {
    const ids = [...cases.keys()].filter((id) => id.startsWith(`TC-${area}-`));
    if (ids.length === 0) errors.push(`Rule 6: implemented area ${area} has no cases in §3`);
    for (const id of ids)
      if (!inTests.has(id)) errors.push(`Rule 6: ${id} (area ${area}) has no test`);
  }

  const securityCases = [...cases.values()].filter((l) => l.startsWith('sec-')).length;
  return {
    errors,
    warnings,
    stats: { cases: cases.size, securityCases, fr: frs.length, sec: secs.length },
  };
}
