// `pnpm --filter api market …` (FR-15.8, LR-51): the owner's Marketplace desk.
//   reports                       open reports
//   pending                       listings with a version waiting for review (OQ-114)
//   show <listing id> <version>   that version's hosts, secrets, pictures and code, as JSON
//   pictures <listing id> <version> <folder>  saves that version's pictures there, to look at
//   approve <listing id> <version> puts that version on the Marketplace (it must be the newest)
//   remove <listing id>           takes a listing off; its buyers' copies stop until each keeps it
//   block <email> | unblock <email> stops an account selling (its listings are removed) / undoes it
import {
  approveListing,
  authRepository,
  blockSeller,
  type Db,
  listingVersion,
  openReports,
  pendingListings,
  removeListing,
  unblockSeller,
  versionPictures,
} from '@dotpane/db';
import * as z from 'zod';

import type { CliIo } from './invite-cli.ts';

const USAGE =
  'usage: market reports | pending | show <listing id> <version> | pictures <listing id> <version> <folder> | approve <listing id> <version> | remove <listing id> | block <email> | unblock <email>';

const CONTROLS =
  // eslint-disable-next-line no-control-regex -- removing them is the point
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

const RAW_IN_JSON = /[\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/**
 * LR-54: sellers and reporters write this text; printed as typed, a terminal code or a line break
 * could forge a row or hide the ones after it. Control characters (C0, DEL, C1, the Unicode line
 * and bidirectional controls) become one space.
 */
export function printable(text: string): string {
  return text.replace(CONTROLS, ' ').replace(/\s+/gu, ' ').trim();
}

/**
 * LR-51: a seller's code for the terminal: JSON, with every control and invisible character
 * (C0, DEL, C1, line and bidirectional controls) escaped, so nothing in it can move the cursor,
 * recolour the screen or hide text.
 */
export function inspectable(value: unknown): string {
  // JSON escapes C0 inside strings itself; what it leaves raw is DEL, C1 and the Unicode controls.
  return JSON.stringify(value, null, 2).replace(RAW_IN_JSON, (run) =>
    Array.from(run, (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`).join(''),
  );
}

const Version = z.coerce.number().int().min(1);

/** What the desk can do outside the database: write a picture into a folder (`pictures` only). */
export interface MarketCliIo extends CliIo {
  write?: (folder: string, name: string, bytes: Buffer) => void;
}

const PICTURE_EXT = { 'image/png': 'png', 'image/webp': 'webp' } as const;

/** Returns the process exit code. */
export async function runMarketCli(
  argv: readonly string[],
  db: Db,
  io: MarketCliIo,
): Promise<number> {
  const [command, arg, ...rest] = argv;
  if (command === 'pictures' && rest.length === 2) {
    const id = z.uuid().safeParse(arg);
    const version = Version.safeParse(rest[0]);
    const folder = rest[1] ?? '';
    if (!id.success || !version.success || folder === '' || io.write === undefined) {
      io.err('market: give a listing id, a version number and a folder');
      return 2;
    }
    const pictures = await versionPictures(db, id.data, version.data);
    for (const p of pictures) {
      // The name is made here, from fixed words: nothing a seller wrote reaches the file system.
      const name = `${id.data}-v${String(p.version)}-${p.kind}.${PICTURE_EXT[p.mime]}`;
      io.write(folder, name, p.bytes);
      io.out(`${name}\t${String(p.width)} × ${String(p.height)}\t${String(p.bytes.length)} bytes`);
    }
    io.out(`${String(pictures.length)} of 3 pictures`);
    return pictures.length === 0 ? 1 : 0;
  }
  const audit = (
    action: 'listing.approve' | 'listing.remove',
    targetId: string,
    meta: Record<string, unknown>,
  ) =>
    authRepository(db).audit.record({
      userId: null,
      action,
      targetType: 'listing',
      targetId,
      meta: { by: 'cli', ...meta },
    });
  if (command === 'pending' && arg === undefined) {
    const rows = await pendingListings(db, 200);
    for (const r of rows) {
      const m = r.manifest as { network?: unknown; secrets?: unknown };
      const hosts = Array.isArray(m.network) ? m.network.map(String).join(',') : '';
      io.out(
        `${r.at.toISOString()}\t${r.id}\tv${String(r.latestVersion)} (live: ${r.approvedVersion === null ? 'none' : `v${String(r.approvedVersion)}`})\t${printable(r.handle ?? r.email)}\t${printable(r.name)}\t${printable(hosts)}`,
      );
    }
    io.out(`${String(rows.length)} waiting`);
    return 0;
  }
  if ((command === 'show' || command === 'approve') && rest.length === 1) {
    const id = z.uuid().safeParse(arg);
    const version = Version.safeParse(rest[0]);
    if (!id.success || !version.success) {
      io.err('market: give a listing id and a version number');
      return 2;
    }
    if (command === 'show') {
      const row = await listingVersion(db, id.data, version.data);
      if (row === undefined) {
        io.err(`market: listing ${id.data} has no version ${String(version.data)}`);
        return 1;
      }
      const pictures = await versionPictures(db, id.data, version.data);
      io.out(
        inspectable({
          listing: row.listing.name,
          version: row.version.number,
          // OQ-117: what buyers will be shown. `market pictures` saves them, to look at.
          pictures: pictures.map((p) => ({
            kind: p.kind,
            type: p.mime,
            size: `${String(p.width)} × ${String(p.height)}`,
            bytes: p.bytes.length,
            sha256: p.sha256,
          })),
          manifest: row.version.manifest,
          html: row.version.html,
          css: row.version.css,
          js: row.version.js,
        }),
      );
      return 0;
    }
    const approved = await approveListing(db, id.data, version.data);
    if (approved) await audit('listing.approve', id.data, { version: version.data });
    io.out(
      approved
        ? `approved v${String(version.data)} of ${id.data}: it is on the Marketplace`
        : `${id.data}: v${String(version.data)} isn't its newest version, or it isn't published`,
    );
    return approved ? 0 : 1;
  }
  if ((command === 'block' || command === 'unblock') && rest.length === 0) {
    const email = z.email().safeParse(arg?.trim().toLowerCase());
    if (!email.success) {
      io.err('market: not an email address');
      return 2;
    }
    const seller = (action: 'seller.block' | 'seller.unblock', userId: string, meta = {}) =>
      authRepository(db).audit.record({
        userId: null,
        action,
        targetType: 'user',
        targetId: userId,
        meta: { by: 'cli', ...meta },
      });
    if (command === 'unblock') {
      const userId = await unblockSeller(db, email.data);
      if (userId !== undefined) await seller('seller.unblock', userId);
      io.out(
        userId !== undefined ? `${email.data} may sell again` : `${email.data} has no account`,
      );
      return userId !== undefined ? 0 : 1;
    }
    const blocked = await blockSeller(db, email.data);
    if (blocked === undefined) {
      io.out(`${email.data} has no account`);
      return 1;
    }
    await seller('seller.block', blocked.userId, { listingsRemoved: blocked.removed });
    io.out(
      `${email.data} can't sell; ${String(blocked.removed)} listing(s) removed, their copies held`,
    );
    return 0;
  }
  if (command === 'reports' && arg === undefined) {
    const rows = await openReports(db, 200);
    for (const r of rows)
      io.out(
        `${r.at.toISOString()}\t${r.listingId}\t${r.status}\t${printable(r.name)}\t${printable(r.reason)}`,
      );
    io.out(`${String(rows.length)} report(s)`);
    return 0;
  }
  if (command === 'remove' && rest.length === 0) {
    const id = z.uuid().safeParse(arg);
    if (!id.success) {
      io.err('market: not a listing id');
      return 2;
    }
    const removed = await removeListing(db, id.data);
    if (removed) await audit('listing.remove', id.data, {});
    io.out(
      removed
        ? `removed listing ${id.data}; its buyers' copies are stopped until each keeps it`
        : `${id.data} isn't a listing on the Marketplace`,
    );
    return 0;
  }
  io.err(USAGE);
  return 2;
}
