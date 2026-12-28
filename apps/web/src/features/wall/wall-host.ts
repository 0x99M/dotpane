// What a pane on the public canvas gets from the page around it (FR-21, SEC-35): nothing that
// leaves the tab. dash.fetch is refused (its frame can't connect anywhere either), dash.alert is
// absent, and dash.storage lives in this tab's memory, so a small game can keep its score while
// the page is open and nothing is ever sent or kept.
import { type HostApi, HostApiError } from '@dotpane/frame-host';

import { createReadOnlyHostApi } from '../share-link/share-host-api.ts';

export const WALL_NO_NETWORK = 'A pane on the public canvas can’t call out.';

export function createWallHostApi(): HostApi {
  return createReadOnlyHostApi(() =>
    Promise.reject(new HostApiError('FORBIDDEN', WALL_NO_NETWORK)),
  );
}
