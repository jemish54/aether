import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTarget, inferExt, isUnderMediaRoot, sanitize } from '../src/services/naming.js';

const roots = { moviesRoot: '/mnt/media/movies', seriesRoot: '/mnt/media/series', tagTmdbFolders: false };

test('sanitize strips illegal characters and trailing dots', () => {
  assert.equal(sanitize('Mission: Impossible / Fallout?'), 'Mission Impossible Fallout');
  assert.equal(sanitize('a\\b*c"d<e>f|g'), 'a b c d e f g');
  assert.equal(sanitize('  Spaces   everywhere.  '), 'Spaces everywhere');
  assert.equal(sanitize('Tab\tand\nnewline'), 'Tab and newline');
  assert.equal(sanitize('???'), 'Untitled');
  assert.equal([...sanitize('x'.repeat(400))].length, 180);
  assert.equal(sanitize('Amélie'), 'Amélie'.normalize('NFC'));
});

test('movie path follows the Silo layout', () => {
  const t = buildTarget({ type: 'movie', title: 'The Matrix', year: '1999', tmdbId: 603 }, roots, 'mkv');
  assert.equal(t.path, '/mnt/media/movies/The Matrix (1999)/The Matrix (1999).mkv');
  assert.equal(t.directory, '/mnt/media/movies/The Matrix (1999)');
  assert.equal(t.filename, 'The Matrix (1999).mkv');
  assert.equal(t.titleFolder, t.directory);
});

test('episode path pads season and episode', () => {
  const t = buildTarget(
    { type: 'tv', title: 'Severance', year: '2022', tmdbId: 95396, season: 2, episode: 7 },
    roots,
    'mp4',
  );
  assert.equal(t.path, '/mnt/media/series/Severance (2022)/Season 02/Severance - S02E07.mp4');
  assert.equal(t.titleFolder, '/mnt/media/series/Severance (2022)');
  assert.throws(() => buildTarget({ type: 'tv', title: 'X', year: null, tmdbId: 1 }, roots, 'mkv'));
});

test('tmdb tag and missing year', () => {
  const t = buildTarget({ type: 'movie', title: 'Dune: Part Two', year: null, tmdbId: 693134 }, { ...roots, tagTmdbFolders: true }, 'mkv');
  assert.equal(t.path, '/mnt/media/movies/Dune Part Two {tmdb-693134}/Dune Part Two.mkv');
});

test('extension inference', () => {
  const s = (protocol: 'http' | 'hls' | 'torrent', url: string, title = '') => ({ protocol, url, title, name: '' });
  assert.equal(inferExt(s('hls', 'https://x/master.m3u8')), 'mp4');
  assert.equal(inferExt(s('http', 'https://x/movie.mp4?token=1')), 'mp4');
  assert.equal(inferExt(s('http', 'https://x/movie.MKV')), 'mkv');
  assert.equal(inferExt(s('torrent', 'magnet:?xt=urn:btih:abc', 'Movie.2020.1080p.WEB.mp4')), 'mp4');
  assert.equal(inferExt(s('http', 'https://x/play?id=9')), 'mkv');
});

test('scan paths must stay inside the media roots', () => {
  assert.ok(isUnderMediaRoot('/mnt/media/movies/The Matrix (1999)', roots));
  assert.ok(isUnderMediaRoot('/mnt/media/series', roots));
  assert.ok(!isUnderMediaRoot('/mnt/media/moviesX', roots));
  assert.ok(!isUnderMediaRoot('/mnt/media/movies/../../etc', roots));
  assert.ok(!isUnderMediaRoot('/etc/passwd', roots));
  assert.ok(!isUnderMediaRoot('media/movies/x', roots));
});
