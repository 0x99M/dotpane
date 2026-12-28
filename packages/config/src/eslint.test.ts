import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
// Virtual files aren't in any tsconfig, so type-aware rules are switched off here.
const eslint = new ESLint({ cwd: root, overrideConfig: tseslint.configs.disableTypeChecked });

async function lint(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((m) => m.ruleId);
}

describe('@dotpane/config eslint', () => {
  it('TC-STA-005 forbids node:crypto outside packages/crypto', async () => {
    const code = "import { randomBytes } from 'node:crypto';\nexport const b = randomBytes(1);\n";
    expect(await lint(code, 'packages/net-guard/src/index.ts')).toContain('no-restricted-imports');
    expect(await lint(code, 'packages/crypto/src/index.ts')).not.toContain('no-restricted-imports');
  });

  it('TC-STA-005 forbids the WebCrypto global outside packages/crypto', async () => {
    const code = 'export const id = crypto.randomUUID();\n';
    expect(await lint(code, 'apps/api/src/index.ts')).toContain('no-restricted-globals');
  });

  it('TC-STA-006 rejects skipped, focused and todo tests', async () => {
    const file = 'packages/net-guard/src/index.test.ts';
    expect(await lint("import { it } from 'vitest';\nit.skip('x', () => {});\n", file)).toContain(
      'vitest/no-disabled-tests',
    );
    expect(await lint("import { it } from 'vitest';\nit.only('x', () => {});\n", file)).toContain(
      'vitest/no-focused-tests',
    );
    expect(await lint("import { it } from 'vitest';\nit.todo('x');\n", file)).toContain(
      'vitest/warn-todo',
    );
  });
});
