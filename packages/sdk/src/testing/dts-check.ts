// TC-RT-033's compiler: pane JS checked against dash.d.ts as the editor checks it (JS with
// checkJs, not strict, as a module). Shared by dash-dts.test.ts and gallery-dts.test.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';

const DASH_DTS = new URL('../dash.d.ts', import.meta.url);

export /** Diagnostics for `files` (name → JS source) compiled against dash.d.ts. */
function check(files: Record<string, string>): Map<string, ts.Diagnostic[]> {
  const dir = mkdtempSync(join(tmpdir(), 'dp-dts-'));
  try {
    const roots = [DASH_DTS.pathname, join(dir, 'globals.d.ts')];
    // Chart.js is loaded at runtime by the chart template; the editor knows nothing about it.
    writeFileSync(roots[1] ?? '', 'declare const Chart: any;\n');
    for (const [name, source] of Object.entries(files)) {
      const path = join(dir, `${name}.js`);
      writeFileSync(path, source);
      roots.push(path);
    }
    const program = ts.createProgram(roots, {
      allowJs: true,
      checkJs: true,
      noEmit: true,
      strict: false,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleDetection: ts.ModuleDetectionKind.Force, // pane JS runs as a module
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      types: [],
    });
    const out = new Map<string, ts.Diagnostic[]>();
    for (const name of Object.keys(files)) {
      const sourceFile = program.getSourceFile(join(dir, `${name}.js`));
      out.set(name, [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
      ]);
    }
    const global = [
      ...program.getGlobalDiagnostics(),
      ...program.getSemanticDiagnostics(program.getSourceFile(DASH_DTS.pathname)),
    ];
    out.set('dash.d.ts', global);
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const text = (d: ts.Diagnostic) =>
  `TS${String(d.code)}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`;
