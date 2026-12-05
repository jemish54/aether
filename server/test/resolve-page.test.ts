import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Stream, StreamEvents } from '@aether/shared';
import { LinkChecker, dispositionName } from '../src/plugins/link-check.js';
import { carriedUrls, isPrivateUrl, pageLinks, resolvePage } from '../src/plugins/resolve-page.js';

const SIZE = 6_762_161_474;

/** A stand-in for the landing pages providers hand out, and the file hosts behind them. */
async function startSite(): Promise<{ server: Server; base: string; hits: string[] }> {
  const hits: string[] = [];
  let base = '';
  const html = (res: import('node:http').ServerResponse, body: string) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=UTF-8' });
    res.end(`<!doctype html><html><body>${body}</body></html>`);
  };
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    hits.push(url);
    const path = url.split('?')[0] ?? '/';
    switch (path) {
      // HubCloud's shape: the page redirects to a generator that carries the file in ?link=.
      case '/hub':
        res.writeHead(302, { location: `/dl.php?link=${encodeURIComponent(`${base}/files/film.mkv`)}` });
        return res.end();
      case '/dl.php':
        return html(res, '<a class="btn" id="downloadBtn">Download Here</a><script>btn.href = params.get("link")</script>');
      case '/b64':
        return html(res, `<a href="/go?u=${Buffer.from(`${base}/files/film.mkv`).toString('base64')}">Server 1</a>`);
      case '/go':
        return html(res, 'Redirecting…');
      case '/meta':
        return html(res, `<meta http-equiv="refresh" content="0; url=/js">`);
      case '/js':
        return html(res, `<script>setTimeout(function(){ window.location.href = "/files/film.mkv"; }, 0)</script>`);
      case '/anchors':
        return html(
          res,
          `<a href="/ads">Win a prize</a> <a href="/style.css">x</a>
           <a class="btn btn-success" href="/files/abc"><i></i> Download Now</a>`,
        );
      case '/assets-only':
        return html(res, `<script src="/app.js"></script><img src="/logo.png"><a href="/about">About</a>`);
      case '/fake-video':
        return html(res, `<a href="/files/fake.mkv">Download</a>`);
      case '/files/film.mkv':
        res.writeHead(206, { 'content-type': 'video/x-matroska', 'content-range': `bytes 0-0/${SIZE}` });
        return res.end('x');
      case '/files/abc':
        res.writeHead(206, {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-0/4000000000',
          'content-disposition': `attachment; filename="The Matrix (1999) 1080p [Hindi DDP 5.1 + English AAC].mkv"`,
        });
        return res.end('x');
      case '/files/fake.mkv':
        return html(res, 'Please wait 10 seconds');
      default:
        if (path.endsWith('.js')) {
          res.writeHead(200, { 'content-type': 'application/javascript' });
          return res.end('');
        }
        return html(res, 'nothing here');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { server, base, hits };
}

const sig = () => AbortSignal.timeout(5_000);
const local = { allowPrivate: true };

test('finds the file behind redirects and a wrapper that carries it in ?link=', async (t) => {
  const { server, base } = await startSite();
  t.after(() => server.close());
  assert.deepEqual(await resolvePage(`${base}/hub`, {}, sig(), local), { url: `${base}/files/film.mkv`, sizeBytes: SIZE, filename: null });
});

test('follows base64 wrappers, meta refresh, script redirects and download buttons', async (t) => {
  const { server, base } = await startSite();
  t.after(() => server.close());
  assert.equal((await resolvePage(`${base}/b64`, {}, sig(), local))?.url, `${base}/files/film.mkv`);
  assert.equal((await resolvePage(`${base}/meta`, {}, sig(), local))?.url, `${base}/files/film.mkv`);
  // An unnamed binary counts when the server names it a video file.
  assert.deepEqual(await resolvePage(`${base}/anchors`, {}, sig(), local), {
    url: `${base}/files/abc`,
    sizeBytes: 4_000_000_000,
    filename: 'The Matrix (1999) 1080p [Hindi DDP 5.1 + English AAC].mkv',
  });
});

test('gives up on pages that only lead to scripts, images or more pages', async (t) => {
  const { server, base, hits } = await startSite();
  t.after(() => server.close());
  assert.equal(await resolvePage(`${base}/assets-only`, {}, sig(), local), null);
  assert.ok(!hits.some((h) => h === '/app.js' || h === '/logo.png'), 'assets are never fetched');
  // A ".mkv" link that serves a page is not a file.
  assert.equal(await resolvePage(`${base}/fake-video`, {}, sig(), local), null);
});

test('never follows links from a page into the home network', async (t) => {
  const { server, base, hits } = await startSite();
  t.after(() => server.close());
  assert.equal(await resolvePage(`${base}/hub`, {}, sig()), null);
  assert.deepEqual(hits, ['/hub', `/dl.php?link=${encodeURIComponent(`${base}/files/film.mkv`)}`]);
  for (const u of ['http://localhost/x', 'http://192.168.1.10:8090/', 'http://10.0.0.1/', 'http://[::1]/', 'http://gopeed:9999/', 'http://172.20.0.3/'])
    assert.equal(isPrivateUrl(u), true, u);
  for (const u of ['https://video-downloads.googleusercontent.com/x', 'http://8.8.8.8/', 'https://172.32.0.1/'])
    assert.equal(isPrivateUrl(u), false, u);
});

test('page parsing helpers', () => {
  assert.deepEqual(carriedUrls('https://a.test/dl.php?link=https://cdn.test/f.mkv&x=1'), ['https://cdn.test/f.mkv']);
  assert.deepEqual(carriedUrls(`https://a.test/go?r=${Buffer.from('https://cdn.test/f.mkv').toString('base64url')}`), ['https://cdn.test/f.mkv']);
  assert.deepEqual(carriedUrls('https://a.test/?id=de2621932d6882d9d575e913b842b5df'), []);
  const { strong, weak } = pageLinks(
    `<a href="https:\\/\\/cdn.test\\/Movie.2020.mkv?t=1&amp;s=2">x</a> <a href="/mirror/2">Mirror 2</a> <a href="/home">Home</a>`,
    'https://a.test/page',
  );
  assert.deepEqual(strong, ['https://cdn.test/Movie.2020.mkv?t=1&s=2']);
  assert.deepEqual(weak, ['https://a.test/mirror/2']);
  assert.equal(dispositionName(`attachment; filename*=UTF-8''A%20B.mkv`), 'A B.mkv');
  assert.equal(dispositionName('attachment; filename="A B.mkv"'), 'A B.mkv');
  assert.equal(dispositionName('inline'), null);
});

test('LinkChecker swaps a resolved page for its file, with size and languages from the file name', async (t) => {
  const { server, base } = await startSite();
  t.after(() => server.close());
  const events: StreamEvents['stream:check'][] = [];
  const checker = new LinkChecker({
    signal: sig(),
    emit: (d) => events.push(d),
    resolve: (url, headers, signal) => resolvePage(url, headers, signal, local),
  });
  const s = (id: string, url: string): Stream => ({
    id, providerKey: 'r:p', provider: 'P', name: 'P', title: id, url, resolution: '1080p', protocol: 'http',
    sizeBytes: null, size: null, seeders: null, headers: {}, codec: null, hdr: null, source: null,
    languages: [], linkKind: null, pageUrl: null, fileIdx: null, alsoFrom: [],
  });
  checker.add([s('hub', `${base}/anchors`), s('dead', `${base}/assets-only`)]);
  await checker.settle(4_000);
  const byId = Object.fromEntries(events.map((e) => [e.id, e]));
  assert.deepEqual(byId.hub, {
    id: 'hub',
    linkKind: 'file',
    sizeBytes: 4_000_000_000,
    size: '3.7 GB',
    url: `${base}/files/abc`,
    pageUrl: `${base}/anchors`,
    languages: ['Hindi', 'English'],
  });
  assert.deepEqual(byId.dead, { id: 'dead', linkKind: 'page', sizeBytes: null, size: null });
});
