// Code blocks and tables scroll sideways on phones, so keyboard users must be able to focus
// them (axe scrollable-region-focusable, SITE-09). Applied to rendered Markdown by
// src/components/FocusableBlocks.astro, so the attribute is in the server HTML.

/** Adds tabindex="0" to every <pre> and <table> opening tag that has no tabindex yet. */
export function focusableBlocks(html: string): string {
  return html.replace(
    /<(pre|table)(?![^>]*\btabindex=)(\s[^>]*)?>/g,
    (_m, tag: string, attrs: string | undefined) => `<${tag} tabindex="0"${attrs ?? ''}>`,
  );
}
