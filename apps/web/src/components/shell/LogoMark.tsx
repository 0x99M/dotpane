// The Dotpane mark (three dots and a pane), beside the word in the sidebar and the phone top bar.
// Decorative: the link it sits in is named by the word.
export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="shrink-0 fill-text"
    >
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="18" cy="6" r="2.2" />
      <circle cx="6" cy="18" r="2.2" />
      <rect x="12.5" y="12.5" width="9" height="9" rx="2.8" />
    </svg>
  );
}
