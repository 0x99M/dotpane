import { describe, expect, it } from 'vitest';

import { loadConfig } from '../config/env.ts';
import { testEnv } from '../testing/env.ts';
import {
  canvasSharedEmail,
  createMailer,
  magicLinkEmail,
  ResendMailer,
  SmtpMailer,
} from './mailer.ts';

describe('mailer', () => {
  it('builds the magic-link email with the link in text and escaped html', () => {
    const m = magicLinkEmail(
      'a@e2e.dotpane.test',
      'https://app.dotpane.com/api/v1/auth/magic-link/verify?token=abc&x="<"',
    );
    expect(m.subject).toBe('Sign in to Dotpane');
    expect(m.text).toContain('verify?token=abc&x="<"');
    expect(m.html).toContain('verify?token=abc&#38;x=&#34;&#60;&#34;');
    expect(m.html).not.toContain('"<"');
  });

  it('the sign-in email: styled HTML with nothing external, the link alone on a text line', () => {
    const m = magicLinkEmail(
      'a<b>@e2e.dotpane.test',
      'https://app.dotpane.com/api/v1/auth/magic-link/verify?token=abc_123-XYZ',
    );
    // Recipient escaped wherever it appears in the HTML.
    expect(m.html).toContain('a&#60;b&#62;@e2e.dotpane.test');
    expect(m.html).not.toContain('a<b>');
    // The button and the copyable URL both carry the link.
    expect(m.html.split('verify?token=abc_123-XYZ')).toHaveLength(3);
    // Mail clients block remote content: no images, stylesheets, fonts or scripts.
    expect(m.html).not.toMatch(/<img|<link|<script|@import|url\(|src=/i);
    // E2E and the smoke test read the link from the text part, on a line of its own.
    expect(m.text.split('\n')).toContain(
      'https://app.dotpane.com/api/v1/auth/magic-link/verify?token=abc_123-XYZ',
    );
    // The lifetime comes from AUTH.magicLinkTtlMs (SEC-12), in both parts.
    for (const part of [m.text, m.html]) expect(part).toContain('expires in 15 minutes');
  });

  it('TC-AU-049 the emails have their own dark colours, and the button stays lime (OQ-137)', () => {
    const m = magicLinkEmail(
      'ada@example.com',
      'https://app.dotpane.com/sign-in/link#abc',
      '118 786',
    );
    // OQ-137: the email has its own dark colours, so a mail app in dark mode doesn't recolour it
    // by its own rules. They are in one <style> block: for apps that follow the system's scheme,
    // and for Outlook.com and the Outlook apps, which mark what they recoloured.
    expect(m.html).toContain('<meta name="color-scheme" content="light dark">');
    expect(m.html.match(/<style>/g)).toHaveLength(1);
    const style = /<style>([\s\S]*?)<\/style>/.exec(m.html)?.[1] ?? '';
    expect(style).toContain('@media (prefers-color-scheme:dark)');
    for (const marked of ['[data-ogsc] .dp-ink', '[data-ogsb] .dp-card', '[data-ogsb] .dp-page'])
      expect(style).toContain(marked);
    // The button stays lime with dark text in the dark, in both kinds of rule.
    expect(style.match(/\.dp-btn\{background:#c9f24d !important/g)).toHaveLength(2);
    expect(style.match(/\.dp-btn-a\{color:#1a1c1f !important/g)).toHaveLength(2);
    // Every class the block names is on an element, and the inline (light) colours are still there.
    for (const name of new Set(style.match(/\.dp-[a-z-]+/g)))
      expect(m.html, name).toMatch(new RegExp(`class="${name.slice(1)}"`));
    expect(m.html).toContain('bgcolor="#c9f24d"');
    expect(m.html).toContain('bgcolor="#ffffff"');
    // Still nothing external.
    expect(m.html).not.toMatch(/<img|<link|<script|@import|url\(|src=/i);
  });

  it('sends through Resend without echoing its response body', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const fake = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify({ echoed: 'token=abc' }), { status }));
    }) as unknown as typeof fetch;
    const mailer = new ResendMailer('re_key', 'Dotpane <login@dotpane.com>', fake);
    await mailer.send({ to: 'a@x.test', subject: 's', text: 't', html: 'h' });
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect(calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer re_key' });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      from: 'Dotpane <login@dotpane.com>',
      to: 'a@x.test',
      subject: 's',
      text: 't',
      html: 'h',
    });
    status = 422;
    await expect(
      mailer.send({ to: 'a@x.test', subject: 's', text: 't', html: 'h' }),
    ).rejects.toThrow(/^resend responded 422$/);
    await mailer.close();
  });

  it('picks SMTP when SMTP_URL is set, Resend otherwise', async () => {
    const smtp = createMailer(loadConfig(testEnv()));
    expect(smtp).toBeInstanceOf(SmtpMailer);
    await smtp.close();
    expect(
      createMailer(loadConfig(testEnv({ SMTP_URL: undefined, RESEND_API_KEY: 're_x' }))),
    ).toBeInstanceOf(ResendMailer);
  });

  it('TC-AU-041 the sign-in and shared-canvas emails link the Terms and the Privacy Policy', () => {
    for (const m of [
      magicLinkEmail('you@example.com', 'https://app.dotpane.com/sign-in/link#abc'),
      canvasSharedEmail('you@example.com', 'owner@example.com', 'C', 'https://app.dotpane.com/s/x'),
    ]) {
      for (const part of [m.text, m.html]) {
        expect(part).toContain('https://dotpane.com/terms');
        expect(part).toContain('https://dotpane.com/privacy');
      }
    }
  });
});
