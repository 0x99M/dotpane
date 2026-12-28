import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  checkTraceability,
  expandIds,
  frIds,
  parseCatalogue,
  secIds,
  siteIds,
} from './traceability.ts';

const prd = '### FR-01\n- FR-01.1 a\n- FR-01.2 b\n';
const tdd =
  '## 11. Security invariants\n| SEC-01 | x |\n| SEC-02 | y |\n## 12. Auth\nSEC-99 outside\n';
const plan = (rows: string, extraCases = '') => `
## 3. Test case catalogue
| ID | Purpose | Steps | Expected | Layer | Links |
| TC-AA-001 | a | s | e | int | FR-01.1 |
| TC-AA-002 | b \\| piped | s | e | sec-int | SEC-01 |
| TC-AA-003 | c | s | e | sec-unit | SEC-02 |
| TC-AA-004 | d | s | e | unit | — |
${extraCases}
## 4. Traceability
${rows}
### 4.4 The check
`;
const good =
  '| FR-01.1 | TC-AA-001 |\n| FR-01.2 | TC-AA-001 |\n| SEC-01 | TC-AA-002 |\n| SEC-02 | TC-AA-003 |\n';
const base = { prd, tdd, testSources: '', implementedAreas: [] as string[] };

describe('traceability check (TC-STA-004)', () => {
  it('extracts FR ids from the PRD and SEC ids only from TDD §11', () => {
    expect(frIds(prd)).toEqual(['FR-01.1', 'FR-01.2']);
    expect(secIds(tdd)).toEqual(['SEC-01', 'SEC-02']);
  });

  it('parses the layer column even with escaped pipes in cells', () => {
    expect(parseCatalogue(plan(good)).cases.get('TC-AA-002')).toBe('sec-int');
  });

  it('expands ranges', () => {
    expect(expandIds('TC-AA-001–TC-AA-003, TC-BB-009')).toEqual([
      'TC-AA-001',
      'TC-AA-002',
      'TC-AA-003',
      'TC-BB-009',
    ]);
  });

  it('passes a consistent plan, warning about unreferenced cases', () => {
    const r = checkTraceability({ ...base, plan: plan(good) });
    expect(r.errors).toEqual([]);
    expect(r.warnings.join()).toContain('TC-AA-004');
  });

  it('rule 1: an unmapped requirement fails', () => {
    const r = checkTraceability({
      ...base,
      plan: plan(good.replace('| FR-01.2 | TC-AA-001 |\n', '')),
    });
    expect(r.errors).toContain('Rule 1: FR-01.2 has no test cases in §4');
  });

  it('rule 1: every SITE requirement in SITE.md §6 needs a row', () => {
    const site = '## 6. Requirements\n| SITE-01 | a |\n| SITE-02 | b |\n## 7. Checks\nSITE-99\n';
    expect(siteIds(site)).toEqual(['SITE-01', 'SITE-02']);
    const r = checkTraceability({ ...base, site, plan: plan(good + '| SITE-01 | TC-AA-004 |\n') });
    expect(r.errors).toEqual(['Rule 1: SITE-02 has no test cases in §4']);
    const broken = checkTraceability({ ...base, site: 'nothing', plan: plan(good) });
    expect(broken.errors).toContain('No SITE-* ids found in SITE.md §6 (parser broken?)');
  });

  it('rule 2: a reference to an undefined case fails', () => {
    const r = checkTraceability({ ...base, plan: plan(`${good}| FR-01.1 | TC-ZZ-001 |\n`) });
    expect(r.errors).toContain('Rule 2: FR-01.1 references undefined TC-ZZ-001');
  });

  it('rule 3: a SEC mapped only to non-security layers fails', () => {
    const r = checkTraceability({
      ...base,
      plan: plan(good.replace('| SEC-01 | TC-AA-002 |', '| SEC-01 | TC-AA-001 |')),
    });
    expect(r.errors).toContain('Rule 3: SEC-01 has no security-layer case');
  });

  it('rule 4: an FR mapped only to unit cases fails', () => {
    const r = checkTraceability({
      ...base,
      plan: plan(good.replace('| FR-01.2 | TC-AA-001 |', '| FR-01.2 | TC-AA-004 |')),
    });
    expect(r.errors).toContain('Rule 4: FR-01.2 has no int/sec-int/e2e/sec-e2e case');
  });

  it('rule 5: duplicate case ids fail', () => {
    const r = checkTraceability({
      ...base,
      plan: plan(good, '| TC-AA-001 | dup | s | e | int | — |'),
    });
    expect(r.errors).toContain('Rule 5: TC-AA-001 is defined more than once in §3');
  });

  it('rule 6: an implemented area needs a test for every case', () => {
    const r = checkTraceability({
      ...base,
      plan: plan(good),
      implementedAreas: ['AA'],
      testSources: "it('TC-AA-001 x')\nit('TC-AA-002')\n",
    });
    expect(r.errors).toEqual([
      'Rule 6: TC-AA-003 (area AA) has no test',
      'Rule 6: TC-AA-004 (area AA) has no test',
    ]);
  });

  it('the real documents pass', () => {
    const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
    const r = checkTraceability({
      ...base,
      prd: read('docs/PRD.md'),
      tdd: read('docs/TDD.md'),
      plan: read('docs/TEST-PLAN.md'),
      site: read('docs/SITE.md'),
    });
    expect(r.errors).toEqual([]);
    expect(r.stats).toMatchObject({ fr: 155, sec: 36 });
  });
});
