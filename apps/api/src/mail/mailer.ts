// Outgoing email (TDD §12): Resend in production, SMTP (Mailpit) in dev/test/staging. The SMTP
// transport is refused in production by the config boot guard (SEC-10, OQ-48).
import { AUTH } from '@dotpane/shared';
import nodemailer, { type Transporter } from 'nodemailer';

import type { Config } from '../config/env.ts';
import {
  button,
  codeBox,
  divider,
  emailLayout,
  escapeHtml,
  note,
  paragraph,
  urlBox,
} from './layout.ts';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
  close(): Promise<void>;
}

export class SmtpMailer implements Mailer {
  readonly #transport: Transporter;
  readonly #from: string;
  constructor(smtpUrl: string, from: string) {
    this.#transport = nodemailer.createTransport(smtpUrl);
    this.#from = from;
  }
  async send(message: MailMessage): Promise<void> {
    await this.#transport.sendMail({ from: this.#from, ...message });
  }
  close(): Promise<void> {
    this.#transport.close();
    return Promise.resolve();
  }
}

/** Resend's REST API (https://resend.com/docs/api-reference/emails/send-email). */
export class ResendMailer implements Mailer {
  readonly #apiKey: string;
  readonly #from: string;
  readonly #fetch: typeof fetch;
  constructor(apiKey: string, from: string, fetchFn: typeof fetch = fetch) {
    this.#apiKey = apiKey;
    this.#from = from;
    this.#fetch = fetchFn;
  }
  async send(message: MailMessage): Promise<void> {
    const res = await this.#fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.#apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.#from, ...message }),
      signal: AbortSignal.timeout(10_000),
    });
    // The response body is not read into the error: it could echo the message (and its link).
    if (!res.ok) throw new Error(`resend responded ${String(res.status)}`);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export function createMailer(config: Config): Mailer {
  return config.email.transport === 'smtp'
    ? new SmtpMailer(config.email.smtpUrl, config.email.from)
    : new ResendMailer(config.email.apiKey, config.email.from);
}

const LINK_MINUTES = AUTH.magicLinkTtlMs / 60_000;
const SUPPORT = 'support@dotpane.com';
// LR-85: these emails reach people who have no account yet; signing in makes one.
const LEGAL_TEXT =
  'Signing in makes an account if you have none, under the Terms (https://dotpane.com/terms) and the Privacy Policy (https://dotpane.com/privacy).';
const LEGAL_HTML =
  'Signing in makes an account if you have none, under the <a href="https://dotpane.com/terms" style="color:#5b6270;">Terms</a> and the <a href="https://dotpane.com/privacy" style="color:#5b6270;">Privacy Policy</a>.';

/**
 * The sign-in email (FR-01, SEC-12). The link is in the text part as a bare URL (E2E and the smoke
 * test read it there) and in the HTML as a button plus a copyable URL. Single use, 15 minutes.
 */
/**
 * The sign-in email: the link, and (OQ-115) a code to type on the sign-in page instead, for
 * when the email is open on another device. The code stays out of the subject and the preview
 * line, which lock screens show.
 */
export function magicLinkEmail(to: string, link: string, code?: string): MailMessage {
  const lifetime =
    code === undefined
      ? `The link works once and expires in ${String(LINK_MINUTES)} minutes.`
      : `The link and the code work once and expire in ${String(LINK_MINUTES)} minutes.`;
  const ignore =
    code === undefined
      ? "If you didn't ask to sign in, ignore this email. Nobody can sign in without the link."
      : "If you didn't ask to sign in, ignore this email. Nobody can sign in without the link or the code. Type the code only on app.dotpane.com, and never give it to anyone.";
  return {
    to,
    subject: 'Sign in to Dotpane',
    text: [
      'Sign in to Dotpane',
      '',
      `Open this link to sign in as ${to}:`,
      '',
      link,
      '',
      ...(code === undefined ? [] : ['Or enter this code on the sign-in page:', '', code, '']),
      lifetime,
      '',
      ignore,
      '',
      '--',
      'Dotpane · https://dotpane.com',
      `Questions? ${SUPPORT}`,
      LEGAL_TEXT,
      '',
    ].join('\n'),
    html: emailLayout({
      title: 'Sign in to Dotpane',
      preview: `Your sign-in link. ${lifetime}`,
      body: [
        paragraph(`Use the button below to sign in as <strong>${escapeHtml(to)}</strong>.`),
        button(link, 'Sign in to Dotpane'),
        ...(code === undefined
          ? []
          : [paragraph('Or enter this code on the sign-in page:'), codeBox(code)]),
        note(escapeHtml(lifetime)),
        divider(),
        note("If the button doesn't work, copy this link into your browser:"),
        urlBox(link),
        note(escapeHtml(ignore)),
      ].join('\n'),
      footer: `Sent to ${escapeHtml(to)} because someone asked to sign in to Dotpane with this address.<br>Dotpane · <a href="https://dotpane.com" style="color:#5b6270;">dotpane.com</a> · <a href="mailto:${SUPPORT}" style="color:#5b6270;">${SUPPORT}</a><br>${LEGAL_HTML}`,
    }),
  };
}

/**
 * FR-20.7: someone shared a canvas with this address. Names the owner's address (they chose to
 * share) and the canvas; the link opens it after sign-in, which makes a Free account if needed.
 */
export function canvasSharedEmail(
  to: string,
  ownerEmail: string,
  rawCanvasName: string,
  link: string,
): MailMessage {
  // LR-41: the subject is Dotpane's words only; the canvas's name, the owner's, goes in the body,
  // quoted, without control characters or line breaks, and cut short.
  const subject = 'A canvas was shared with you on Dotpane';
  const canvasName = plainName(rawCanvasName);
  const how =
    "Sign in with this address to open it. If you don't have an account, signing in makes one, on the Free plan.";
  const ignore =
    "You got this because someone shared a canvas with this address. If you don't want it, ignore this email: nothing is shared with you until you sign in.";
  const stop = `To get no more of these invitations, write to ${SUPPORT} and we'll stop them.`;
  return {
    to,
    subject,
    text: [
      subject,
      '',
      `${ownerEmail} shared the canvas “${canvasName}” with you on Dotpane. You can see it, not change it.`,
      '',
      how,
      '',
      link,
      '',
      ignore,
      stop,
      '',
      '--',
      'Dotpane · https://dotpane.com',
      `Questions? ${SUPPORT}`,
      LEGAL_TEXT,
      '',
    ].join('\n'),
    html: emailLayout({
      title: 'A canvas was shared with you',
      preview: `${ownerEmail} shared “${canvasName}” with you. You can see it, not change it.`,
      body: [
        paragraph(
          `<strong>${escapeHtml(ownerEmail)}</strong> shared the canvas <strong>${escapeHtml(canvasName)}</strong> with you on Dotpane. You can see it, not change it.`,
        ),
        note(escapeHtml(how)),
        button(link, `Open ${canvasName}`),
        divider(),
        note("If the button doesn't work, copy this link into your browser:"),
        urlBox(link),
        note(escapeHtml(ignore)),
        note(escapeHtml(stop)),
      ].join('\n'),
      footer: `Sent to ${escapeHtml(to)} because ${escapeHtml(ownerEmail)} shared a canvas with this address.<br>Dotpane · <a href="https://dotpane.com" style="color:#5b6270;">dotpane.com</a> · <a href="mailto:${SUPPORT}" style="color:#5b6270;">${SUPPORT}</a><br>${LEGAL_HTML}`,
    }),
  };
}

/** The layout's small grey line, under a name that a parameter called `note` doesn't hide. */
const hint = note;

export type WallDecision = 'approved' | 'sent_back' | 'taken_down';

/**
 * FR-21.11: Dotpane's answer about a pane sent for the public canvas, to its owner: approved,
 * sent back with a note, or taken down with a note. The subject is Dotpane's words only; the
 * pane's name is the owner's own text and goes in the body, cleaned as LR-41 has it. The note is
 * the operator's.
 */
export function wallDecisionEmail(
  to: string,
  decision: WallDecision,
  rawName: string,
  note: string | null,
  appOrigin: string,
): MailMessage {
  const name = plainName(rawName);
  const subject = {
    approved: 'Your pane is on the public canvas',
    sent_back: 'Your public pane was sent back',
    taken_down: 'Your public pane was taken down',
  }[decision];
  const what = {
    approved: `We approved “${name}”. It is in the list on the public canvas now, and in the daily draw for the wall from tomorrow.`,
    sent_back: `We looked at “${name}” and sent it back. Nothing changed for anyone else: a version approved before stays public.`,
    taken_down: `We took “${name}” off the public canvas. Nobody sees it now.`,
  }[decision];
  const next = {
    approved: 'You can change it at any time; a change is reviewed before it replaces this one.',
    sent_back: 'Change it and send it again from your page.',
    taken_down: 'Change it and send it again from your page to bring it back.',
  }[decision];
  const link = `${appOrigin}/wall/mine`;
  const said = note === null ? [] : [`Our note: ${plainName(note)}`, ''];
  return {
    to,
    subject,
    text: [
      subject,
      '',
      what,
      '',
      ...said,
      next,
      '',
      link,
      '',
      '--',
      'Dotpane · https://dotpane.com',
      `Questions? ${SUPPORT}`,
      '',
    ].join('\n'),
    html: emailLayout({
      title: subject,
      preview: what,
      body: [
        paragraph(escapeHtml(what)),
        ...(note === null
          ? []
          : [paragraph(`<strong>Our note:</strong> ${escapeHtml(plainName(note))}`)]),
        hint(escapeHtml(next)),
        button(link, 'Open your public pane'),
        divider(),
        hint("If the button doesn't work, copy this link into your browser:"),
        urlBox(link),
      ].join('\n'),
      footer: `Sent to ${escapeHtml(to)} because you sent a pane for Dotpane’s public canvas.<br>Dotpane · <a href="https://dotpane.com" style="color:#5b6270;">dotpane.com</a> · <a href="mailto:${SUPPORT}" style="color:#5b6270;">${SUPPORT}</a>`,
    }),
  };
}

/**
 * SEC-36: an operator is told each time their desk is opened, so an opening that wasn't theirs
 * is seen. It names no code and no secret; the time is UTC.
 */
export function deskOpenedEmail(to: string, at: Date, appOrigin: string): MailMessage {
  const when = `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const subject = 'The operator desk was opened';
  const what = `The operator desk was opened with your address and a code from your authenticator app, at ${when}. It stays open for that browser for a short while and then locks.`;
  const next = `If this was not you, sign out everywhere from your account and change the desk’s secret for this address (OPERATORS) at once.`;
  const link = `${appOrigin}/account`;
  return {
    to,
    subject,
    text: [
      subject,
      '',
      what,
      '',
      next,
      '',
      link,
      '',
      '--',
      'Dotpane · https://dotpane.com',
      '',
    ].join('\n'),
    html: emailLayout({
      title: subject,
      preview: what,
      body: [paragraph(escapeHtml(what)), paragraph(escapeHtml(next)), urlBox(link)].join('\n'),
      footer: `Sent to ${escapeHtml(to)} because this address is an operator of Dotpane.`,
    }),
  };
}

/** LR-41: a name from a user, safe in an email: no control characters or breaks, 80 at most. */
export function plainName(name: string): string {
  // eslint-disable-next-line no-control-regex -- removing them is the point
  const flat = name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu, ' ').trim();
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
}
