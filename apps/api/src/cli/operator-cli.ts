// The operator desk's own command (SEC-36):
//   operator new <address> <file>   a new secret for that address's authenticator app
// It makes the secret and writes it to a file only its reader can open: the secret itself, the
// line an authenticator app reads, and the pair to put in OPERATORS. Nothing secret is printed,
// so nothing secret lands in a terminal's history or a log. It touches no database: the list of
// operators is the api's own setting, and this command cannot change it.
import { generateTotpSecret, totpUri } from '@dotpane/crypto';
import * as z from 'zod';

import type { CliIo } from './invite-cli.ts';

const USAGE = 'usage: operator new <address> <file>';

export interface OperatorCliIo extends CliIo {
  /** Writes a file nobody else can read (0600), and fails if it is already there. */
  writeSecret: (file: string, text: string) => void;
}

/** Returns the process exit code. */
export function runOperatorCli(argv: readonly string[], io: OperatorCliIo): number {
  const [command, address, file, ...rest] = argv;
  if (command !== 'new' || file === undefined || file === '' || rest.length > 0) {
    io.err(USAGE);
    return 2;
  }
  const email = z.email().safeParse(address?.trim().toLowerCase());
  if (!email.success) {
    io.err('operator: not an email address');
    return 2;
  }
  const secret = generateTotpSecret();
  try {
    io.writeSecret(
      file,
      [
        `Operator: ${email.data}`,
        '',
        'In your authenticator app, add an account with this secret (time-based, 6 digits, 30 seconds):',
        secret,
        '',
        'Or give the app this line (as text or as a QR code you make yourself, on this computer):',
        totpUri('Dotpane desk', email.data, secret),
        '',
        'Then add this pair to the api’s OPERATORS setting (pairs are separated by commas):',
        `${email.data}:${secret}`,
        '',
        'Delete this file when both are done. Anyone who has the secret can make your codes.',
        '',
      ].join('\n'),
    );
  } catch {
    io.err(`operator: could not write ${file} (it must not exist yet)`);
    return 1;
  }
  io.out(`wrote ${file}: open it yourself; nothing in it was printed here`);
  return 0;
}
