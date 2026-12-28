// An invite link (FR-16.7): renders nothing, sets `dp_ref` and redirects to /sign-in
// (server/invite-link.ts). Public: it works without a session (PUBLIC_PAGE_PREFIXES).
import { config } from '../../../config.ts';
import { inviteLinkResponse } from '../../../server/invite-link.ts';

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const next = new URL(request.url).searchParams.get('next') ?? undefined;
  return inviteLinkResponse(code, config().appOrigin, next);
}
