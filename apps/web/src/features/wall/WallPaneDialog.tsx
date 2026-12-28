'use client';
// A pane of the public canvas, opened (FR-21.8): the pane at its own size, what its owner wrote
// beside it, the one address they gave as the only way out, and a way to report it.
import type { HostApi } from '@dotpane/frame-host';
import { WALL, WALL_CATEGORY_LABELS, type WallCard, wallPx } from '@dotpane/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { Button, buttonClasses } from '../../components/ui/Button.tsx';
import { Dialog } from '../../components/ui/Dialog.tsx';
import { Icon } from '../../components/ui/Icon.tsx';
import { Textarea } from '../../components/ui/Textarea.tsx';
import { useToast } from '../../components/ui/Toast.tsx';
import { api, endpoints, errorMessage } from '../../lib/api/index.ts';
import { useElementWidth } from '../../lib/dom-hooks.ts';
import { linkHost } from './wall-picture.ts';
import { WallPane } from './WallPane.tsx';

export function WallPaneDialog({
  pane,
  hostApi,
  nextDraw,
  onClose,
}: {
  pane: WallCard | undefined;
  hostApi: HostApi;
  /** "9 h 12 min": when the next order is. */
  nextDraw: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const room = useRef<HTMLDivElement>(null);
  const width = useElementWidth(room);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  const report = useMutation({
    mutationFn: (id: string) =>
      api.call(endpoints.reportWallPane, { params: { id }, body: { reason: reason.trim() } }),
    onSuccess: () => {
      setReporting(false);
      setReason('');
      toast({ title: 'Reported. Thank you.', description: 'Dotpane will look at this pane.' });
    },
  });
  // FR-21.10: the owner is told how often their pane was opened and its link followed. A count,
  // sent once for each opening; if it fails nothing is shown and nothing is lost.
  const openId = pane?.id;
  useEffect(() => {
    if (openId === undefined) return;
    void api
      .call(endpoints.wallHit, { params: { id: openId }, body: { kind: 'open' } })
      .catch(() => undefined);
  }, [openId]);
  const close = () => {
    setReporting(false);
    setReason('');
    report.reset();
    onClose();
  };
  const scale = pane === undefined || width === 0 ? 1 : Math.min(1, width / wallPx(pane.w));
  return (
    <Dialog
      open={pane !== undefined}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={pane?.name ?? ''}
      titleNote={pane === undefined ? undefined : `by ${pane.by}`}
      size="wide"
      ruled
    >
      {pane !== undefined && (
        <div className="flex flex-col gap-6 md:flex-row">
          <div ref={room} className="min-w-0 md:flex-1">
            <div className="dp-dots-fine grid place-items-center rounded-control bg-bg p-4">
              <WallPane pane={pane} hostApi={hostApi} scale={scale * 0.94} interactive eager />
            </div>
          </div>
          <div className="flex flex-col gap-4 md:w-[300px] md:shrink-0">
            <ul className="flex flex-wrap gap-1.5" aria-label="Categories">
              {pane.categories.map((c) => (
                <li key={c} className="rounded-pill bg-surface-muted px-2.5 py-1 text-xs font-bold">
                  {WALL_CATEGORY_LABELS[c]}
                </li>
              ))}
            </ul>
            {pane.tagline !== '' && <p className="text-sm leading-relaxed">{pane.tagline}</p>}
            <div className="flex flex-col gap-1.5">
              <a
                href={pane.link}
                target="_blank"
                // No opener and no referrer; and for search engines, a link a user gave (FR-21.12).
                rel="noopener noreferrer nofollow ugc"
                className={buttonClasses('primary')}
                onClick={() => {
                  void api
                    .call(endpoints.wallHit, { params: { id: pane.id }, body: { kind: 'click' } })
                    .catch(() => undefined);
                }}
              >
                Visit {linkHost(pane.link)}
                <Icon name="external" size={18} />
              </a>
              <p className="text-center text-xs text-muted">
                Opens their site in a new tab. Dotpane has not checked that site.
              </p>
            </div>
            <p className="rounded-row bg-surface-muted px-3 py-2.5 text-[13px] font-semibold">
              {pane.onWall
                ? `In the first rows today. A new order in ${nextDraw}.`
                : `On the wall, further down today. A new order in ${nextDraw}.`}
            </p>
            {reporting ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (reason.trim() !== '') report.mutate(pane.id);
                }}
              >
                <Textarea
                  label="What is wrong with this pane?"
                  rows={3}
                  maxLength={WALL.maxReasonLength}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                  }}
                  {...(report.isError ? { error: errorMessage(report.error) } : {})}
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      setReporting(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    variant="ink"
                    disabled={reason.trim() === '' || report.isPending}
                  >
                    Send report
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex items-center justify-between text-[13px] font-semibold text-muted">
                <button
                  type="button"
                  className="flex min-h-11 items-center gap-1.5 hover:text-text"
                  onClick={() => {
                    setReporting(true);
                  }}
                >
                  Report this pane
                </button>
                <button
                  type="button"
                  className="flex min-h-11 items-center gap-1.5 hover:text-text"
                  onClick={() => {
                    const url = `${window.location.origin}/wall?pane=${pane.id}`;
                    void navigator.clipboard.writeText(url).then(
                      () => {
                        toast({ title: 'Link copied.' });
                      },
                      () => {
                        toast({
                          title: 'Couldn’t copy the link.',
                          description: url,
                          tone: 'danger',
                        });
                      },
                    );
                  }}
                >
                  <Icon name="copy" size={16} />
                  Copy its link
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
