// The operator desk (FR-24, SEC-36, TDD §5.14): the shapes of what it reads and sends. The desk
// is for Dotpane's own operators: every route answers 404 to anyone who is not on the list or
// has not unlocked it, so nothing here is ever sent to a user.
import * as z from 'zod';

import { PLANS } from './limits.ts';
import { WALL } from './wall.ts';

export const DESK = {
  /** How long an unlock lasts, in that browser's session. */
  unlockMinutes: 30,
  /** Codes that may be tried in `lockMinutes`; after that the desk refuses until they pass. */
  codeTries: 5,
  lockMinutes: 15,
  /** What a queue, the reports and the log show at most. */
  listLimit: 200,
  maxNoteLength: WALL.maxNoteLength,
} as const;

const Id = z.uuid();
const At = z.iso.datetime({ offset: true });

/** Whether this operator's desk is open in this browser, and until when. */
export const DeskStateSchema = z.strictObject({ unlocked: z.boolean(), until: At.nullable() });
/** The six digits an authenticator app shows. */
export const DeskUnlockRequestSchema = z.strictObject({ code: z.string().regex(/^[0-9]{6}$/) });
/** The operator's words to an owner, sent by email with the decision. */
export const DeskNoteRequestSchema = z.strictObject({
  note: z.string().trim().min(1).max(DESK.maxNoteLength),
});
/** What a decision did: `done` is false when there was nothing to decide (someone was faster). */
export const DeskDecisionSchema = z.strictObject({ done: z.boolean(), emailed: z.boolean() });

// --- the public canvas (FR-21.7) ----------------------------------------------------------------
/** A version of a public pane as its owner sent it: text only, shown as text and run in a sandbox. */
export const DeskWallVersionSchema = z.strictObject({
  name: z.string(),
  by: z.string(),
  tagline: z.string(),
  link: z.string(),
  categories: z.array(z.string()),
  html: z.string(),
  css: z.string(),
  js: z.string(),
});
const WallRow = {
  id: Id,
  /** The owner's plan when it was sent, which gives the pane its size. */
  sizePlan: z.enum(PLANS),
  /** The owner's address, masked: `a•••@example.com`. */
  account: z.string(),
  sentAt: At,
  /** What anyone sees now: nothing yet, a version approved before, or one that was taken down. */
  publicNow: z.enum(['no', 'yes', 'taken_down']),
};
export const DeskWallQueueSchema = z.strictObject({
  panes: z.array(z.strictObject({ ...WallRow, name: z.string() })).max(DESK.listLimit),
});
export const DeskWallPaneSchema = z.strictObject({
  ...WallRow,
  /** The version waiting for review; null when nothing waits (then `live` is what there is). */
  pending: DeskWallVersionSchema.nullable(),
  /** The version that is public, or was until it was taken down. */
  live: DeskWallVersionSchema.nullable(),
});

// --- the Marketplace (LR-51) --------------------------------------------------------------------
const MarketFiles = z.strictObject({
  number: z.int().min(1),
  /** As stored: read as text by the desk, never trusted. */
  manifest: z.unknown(),
  html: z.string(),
  css: z.string(),
  js: z.string(),
});
export const DeskMarketQueueSchema = z.strictObject({
  listings: z
    .array(
      z.strictObject({
        id: Id,
        name: z.string(),
        /** The seller's handle, or their address, masked. */
        seller: z.string(),
        latestVersion: z.int().min(1),
        approvedVersion: z.int().min(1).nullable(),
        sentAt: At,
        hosts: z.array(z.string()),
      }),
    )
    .max(DESK.listLimit),
});
export const DeskMarketVersionSchema = z.strictObject({
  id: Id,
  name: z.string(),
  seller: z.string(),
  status: z.string(),
  latestVersion: z.int().min(1),
  /** The version being read. */
  version: MarketFiles,
  /** The version buyers have now, to compare with; null for a first one. */
  approved: MarketFiles.nullable(),
  /** The pictures buyers will be shown: stills the api checked when they were uploaded (SEC-33). */
  pictures: z
    .array(
      z.strictObject({
        kind: z.string(),
        mime: z.enum(['image/png', 'image/webp']),
        width: z.int().min(1),
        height: z.int().min(1),
        /** The picture's bytes, base64. */
        data: z.string(),
      }),
    )
    .max(3),
});
export const DeskApproveListingRequestSchema = z.strictObject({ version: z.int().min(1) });

// --- reports and the log ------------------------------------------------------------------------
export const DeskReportsSchema = z.strictObject({
  wall: z
    .array(z.strictObject({ at: At, paneId: Id, name: z.string(), reason: z.string() }))
    .max(DESK.listLimit),
  market: z
    .array(
      z.strictObject({
        at: At,
        listingId: Id,
        name: z.string(),
        status: z.string(),
        reason: z.string(),
      }),
    )
    .max(DESK.listLimit),
});
/** What operators did, newest first: at the desk and from the commands. */
export const DeskLogSchema = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        at: At,
        action: z.string(),
        /** `desk`, `cli`, or nothing said. */
        by: z.string(),
        target: z.string().nullable(),
        note: z.string().nullable(),
      }),
    )
    .max(DESK.listLimit),
});

export type DeskState = z.infer<typeof DeskStateSchema>;
export type DeskDecision = z.infer<typeof DeskDecisionSchema>;
export type DeskWallQueue = z.infer<typeof DeskWallQueueSchema>;
export type DeskWallPane = z.infer<typeof DeskWallPaneSchema>;
export type DeskWallVersion = z.infer<typeof DeskWallVersionSchema>;
export type DeskMarketQueue = z.infer<typeof DeskMarketQueueSchema>;
export type DeskMarketVersion = z.infer<typeof DeskMarketVersionSchema>;
export type DeskReports = z.infer<typeof DeskReportsSchema>;
export type DeskLog = z.infer<typeof DeskLogSchema>;

/**
 * Characters that can hide or reorder what a reader sees: control characters other than tab and
 * the line breaks, and the Unicode line and bidirectional controls (LR-54). The desk shows code
 * with each one made visible, and says when a version has any.
 */
export const HIDDEN_CHARACTERS =
  // eslint-disable-next-line no-control-regex -- finding them is the point
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;

/** The text with each hidden character written out as `\u202e`, so none can do its work. */
export function showHidden(text: string): string {
  return text.replace(
    HIDDEN_CHARACTERS,
    (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`,
  );
}

/** How many hidden characters a text has. */
export function countHidden(text: string): number {
  return text.match(HIDDEN_CHARACTERS)?.length ?? 0;
}
