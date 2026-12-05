import type { DownloadBody, DownloadCreated, DownloadMedia, Stream } from '@aether/shared';
import type { QueryClient } from '@tanstack/react-query';
import { ApiRequestError, send } from './api';
import { toast } from './toast';
import { setTransfersOpen } from './ui';

export function downloadBody(media: DownloadMedia, s: Stream): DownloadBody {
  return {
    media,
    stream: {
      url: s.url,
      protocol: s.protocol,
      headers: s.headers,
      title: s.title.slice(0, 2000),
      name: s.name.slice(0, 500),
      linkKind: s.linkKind,
      pageUrl: s.pageUrl,
      fileIdx: s.fileIdx,
    },
  };
}

/** Sends one stream to Gopeed and reports it. Returns the created task, or null on failure. */
export async function sendToGopeed(
  qc: QueryClient,
  media: DownloadMedia,
  stream: Stream,
  opts: { quiet?: boolean } = {},
): Promise<DownloadCreated | null> {
  try {
    const created = await send<DownloadCreated>('POST', '/downloads', downloadBody(media, stream));
    void qc.invalidateQueries({ queryKey: ['transfers'] });
    if (!opts.quiet) {
      toast({
        tone: 'ok',
        title: 'Sent to Gopeed',
        detail: created.path,
        action: { label: 'Transfers', run: () => setTransfersOpen(true) },
      });
    }
    return created;
  } catch (err) {
    const msg = err instanceof ApiRequestError ? err.message : 'Could not reach the Aether server';
    toast({ tone: 'error', title: 'Download not sent', detail: msg });
    return null;
  }
}
