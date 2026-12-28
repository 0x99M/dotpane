// The operator's desk for the public canvas (FR-21.7, SEC-35):
//   wall pending                      what waits for review, the oldest first
//   wall show <id> [folder]           what was sent; with a folder, also files to look at it
//   wall approve <id>                 the version waiting becomes public
//   wall reject <id> <note…>          it is sent back with a note; an approved version stays up
//   wall remove <id> <note…>          a public pane is taken down, with a note for its owner
//   wall reports                      the newest reports
//   wall redraw                       the panes' sizes are read from their plans again on the next
//                                     visit (every public pane is on the wall at once: OQ-160)
// A pane is public only after `approve`; every decision is written to the audit log.
import {
  approveWallPane,
  authRepository,
  type Db,
  dropWallDraw,
  rejectWallPane,
  removeWallPane,
  type WallPane,
  wallPaneById,
  wallPaneOwnerEmail,
  wallReportsList,
  wallReviewQueue,
  type WallSnapshot,
} from '@dotpane/db';
import { WALL, WALL_SIZES, wallDay, wallPx } from '@dotpane/shared';
import * as z from 'zod';

import { type MailMessage, type WallDecision, wallDecisionEmail } from '../mail/mailer.ts';
import type { CliIo } from './invite-cli.ts';
import { inspectable, printable } from './market-cli.ts';

const USAGE =
  'usage: wall pending | show <id> [folder] | approve <id> | reject <id> <note> | remove <id> <note> | reports | redraw';

/**
 * What the desk can do outside the database: write a file into a folder (`show` only), and send
 * the owner an email about a decision (FR-21.11). Without `mail` the decision is made all the
 * same and the desk says nobody was told.
 */
export interface WallCliIo extends CliIo {
  write?: (folder: string, name: string, text: string) => void;
  mail?: (message: MailMessage) => Promise<void>;
  /** The app's address, for the link in the email. */
  appOrigin?: string;
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/gu,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

/**
 * One page to look at a pane before approving it: the code as it would run, at its size, in a
 * frame that can load nothing and reach nothing (its own CSP and sandbox), beside what its owner
 * wrote. The page itself runs no script of the pane's outside that frame.
 */
export function reviewPage(row: WallPane, version: WallSnapshot): string {
  const size = WALL_SIZES[row.sizePlan];
  const doc =
    `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:">` +
    `<style>html,body{margin:0;height:100%}</style><style>${version.css.replace(/<\/style/giu, '<\\/style')}</style>` +
    `<div id="pane-root" style="height:100%">${version.html}</div>` +
    `<script>window.dash=Object.freeze({props:{},theme:{},log(){},onProps(){return()=>{}},onResize(){return()=>{}},on(){return()=>{}},emit(){},refresh(){return()=>{}}});</script>` +
    `<script type="module">${version.js.replace(/<\/script/giu, '<\\/script')}</script>`;
  return (
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Review: ${escapeHtml(version.name)}</title>` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src 'self' about: data:">` +
    `<body style="margin:24px;font:14px/1.5 system-ui,sans-serif;background:#eceef1">` +
    `<h1 style="font-size:18px">${escapeHtml(version.name)} <small>by ${escapeHtml(version.by)}</small></h1>` +
    `<p>${escapeHtml(version.tagline)}</p><p>Link: ${escapeHtml(version.link)}<br>Categories: ${escapeHtml(version.categories.join(', '))}<br>Size: ${String(size.w)} × ${String(size.h)} (${row.sizePlan})</p>` +
    `<iframe sandbox="allow-scripts" title="The pane" style="width:${String(wallPx(size.w))}px;height:${String(wallPx(size.h))}px;border:0;border-radius:20px;background:#fff" srcdoc="${escapeHtml(doc)}"></iframe>` +
    `</body></html>`
  );
}

/** Returns the process exit code. */
export async function runWallCli(argv: readonly string[], db: Db, io: WallCliIo): Promise<number> {
  const [command, arg, ...rest] = argv;
  const audit = (
    action: 'wall.approve' | 'wall.reject' | 'wall.remove',
    targetId: string,
    meta = {},
  ) =>
    authRepository(db).audit.record({
      userId: null,
      action,
      targetType: 'wall_pane',
      targetId,
      meta: { by: 'cli', ...meta },
    });

  /** Tells the owner; a failure is said and changes nothing that was decided. */
  const tell = async (decision: WallDecision, row: WallPane, note: string | null) => {
    const to = await wallPaneOwnerEmail(db, row.id);
    if (io.mail === undefined || to === undefined) {
      io.out('the owner was not emailed (no mailer here): they see it on their page');
      return;
    }
    const name = decision === 'approved' ? (row.live?.name ?? row.name) : row.name;
    try {
      await io.mail(
        wallDecisionEmail(to, decision, name, note, io.appOrigin ?? 'https://app.dotpane.com'),
      );
      io.out('the owner was emailed');
    } catch {
      io.out('the owner could not be emailed: they see it on their page');
    }
  };

  if (command === 'pending' && arg === undefined) {
    const rows = await wallReviewQueue(db);
    for (const r of rows)
      io.out(
        `${(r.pendingAt ?? r.updatedAt).toISOString()}\t${r.id}\t${r.sizePlan}\t(public now: ${r.live === null ? 'no' : r.removedAt === null ? 'yes' : 'taken down'})\t${printable(r.email)}\t${printable(r.pending?.name ?? '')}\t${printable(r.pending?.link ?? '')}`,
      );
    io.out(`${String(rows.length)} waiting`);
    return 0;
  }
  if (command === 'reports' && arg === undefined) {
    const rows = await wallReportsList(db, 200);
    for (const r of rows)
      io.out(
        `${r.createdAt.toISOString()}\t${r.wallPaneId}\t${printable(r.name)}\t${printable(r.reason)}`,
      );
    io.out(`${String(rows.length)} reports`);
    return 0;
  }
  if (command === 'redraw' && arg === undefined) {
    const day = wallDay(new Date());
    const dropped = await dropWallDraw(db, day);
    io.out(
      dropped
        ? `the sizes read for ${day} are forgotten: the next visit reads them from the plans again`
        : `no sizes were read yet for ${day}`,
    );
    return 0;
  }
  const id = z.uuid().safeParse(arg);
  if (command === 'show' && rest.length <= 1) {
    if (!id.success) {
      io.err('wall: give a pane id');
      return 2;
    }
    const row = await wallPaneById(db, id.data);
    const version = row?.pending ?? row?.live;
    if (row === undefined || version == null) {
      io.err(`wall: ${id.data} has nothing sent`);
      return 1;
    }
    io.out(
      inspectable({
        id: row.id,
        waiting: row.pending !== null,
        public: row.live !== null && row.removedAt === null,
        size: row.sizePlan,
        ...version,
      }),
    );
    const folder = rest[0];
    if (folder !== undefined && folder !== '' && io.write !== undefined) {
      io.write(folder, `${row.id}.html`, reviewPage(row, version));
      io.out(`wrote ${row.id}.html: open it in a browser to see the pane`);
    }
    return 0;
  }
  if (command === 'approve' && rest.length === 0) {
    if (!id.success) {
      io.err('wall: give a pane id');
      return 2;
    }
    const row = await approveWallPane(db, id.data, new Date());
    if (row !== undefined) {
      await audit('wall.approve', id.data);
      await tell('approved', row, null);
    }
    io.out(
      row === undefined
        ? `${id.data}: nothing is waiting for review`
        : `approved ${id.data}: it is in the list now, and in the draw from tomorrow`,
    );
    return row === undefined ? 1 : 0;
  }
  if ((command === 'reject' || command === 'remove') && rest.length > 0) {
    const note = z.string().trim().min(1).max(WALL.maxNoteLength).safeParse(rest.join(' '));
    if (!id.success || !note.success) {
      io.err(`wall: give a pane id and a note of at most ${String(WALL.maxNoteLength)} characters`);
      return 2;
    }
    const row =
      command === 'reject'
        ? await rejectWallPane(db, id.data, note.data, new Date())
        : await removeWallPane(db, id.data, note.data, new Date());
    if (row !== undefined) {
      await audit(command === 'reject' ? 'wall.reject' : 'wall.remove', id.data, {
        note: note.data,
      });
      await tell(command === 'reject' ? 'sent_back' : 'taken_down', row, note.data);
    }
    io.out(
      row === undefined
        ? command === 'reject'
          ? `${id.data}: nothing is waiting for review`
          : `${id.data}: it has no public version`
        : command === 'reject'
          ? `sent ${id.data} back with your note`
          : `took ${id.data} down: nobody sees it until a new version is approved`,
    );
    return row === undefined ? 1 : 0;
  }
  io.err(USAGE);
  return 2;
}
