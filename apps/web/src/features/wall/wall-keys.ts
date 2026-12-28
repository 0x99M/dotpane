// The query keys of the public canvas (FR-21), apart from the components that run panes: the
// side menu reads the day's wall too and must not pull the pane frame in with it.
export const wallKeys = {
  today: ['wall', 'today'] as const,
  list: (category: string | undefined, q: string) => ['wall', 'list', category ?? '', q] as const,
  code: (id: string) => ['wall', 'code', id] as const,
  gallery: ['wall', 'gallery'] as const,
  galleryCode: (slug: string) => ['wall', 'gallery-code', slug] as const,
  mine: ['wall', 'mine'] as const,
};
