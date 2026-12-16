import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { DigestRow, ReadNightResult } from '../src/digest/types.js';

const night = '2026-10-28';
const endpoints = [`/digest/${night}`, `/api/digest/${night}`];
const config = {
  adapter: 'shim',
  installed: '2026-10-29T14:06:00+01:00',
  beatEverySeconds: 60,
};

function event(job: string, status = 'ok', owner: string | null = 'rook', at = `${night}T12:00:00+02:00`) {
  return JSON.stringify({ at, job, status, owner });
}

function text(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/&mdash;|&#8212;|&#x2014;/gi, '—')
    .replace(/\s+/g, ' ').trim();
}

function tableRows(html: string) {
  return [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .filter(([, contents]) => /<td\b/i.test(contents))
    .map(([markup, contents]) => ({
      markup,
      cells: [...contents.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
        .map(([, , cell]) => text(cell)),
    }));
}

function hasWarning(markup: string) {
  return /class\s*=\s*["'][^"']*\bwarn\b[^"']*["']/i.test(markup);
}

describe('digest routes', () => {
  let runsDir: string | undefined;

  beforeEach(async () => {
    // Keep generated nights local to the test, never in the checked-in runs/.
    runsDir = await mkdtemp(join(process.cwd(), '.digest-route-tests-'));
  });

  afterEach(async () => {
    if (runsDir) await rm(runsDir, { recursive: true, force: true });
    runsDir = undefined;
  });

  function app() {
    if (!runsDir) throw new Error('test runs directory is not initialized');
    return createApp({ ...config, runsDir });
  }

  async function writeNight(lines: string[]) {
    if (!runsDir) throw new Error('test runs directory is not initialized');
    await writeFile(join(runsDir, `${night}.jsonl`), lines.join('\n'));
  }

  async function writeDisplayNight() {
    await writeNight([
      event('middle', 'retry'),
      event('alpha', 'ok', null, `${night}T01:00:00-03:00`),
      JSON.stringify({
        at: `${night}T10:00:00+02:00`,
        job: 'Zulu',
        status: 'fail',
        owner: 'rook',
        error: 'temporary outage',
      }),
      event('alpha', 'retry', 'previous-owner', `${night}T07:00:00+05:30`),
      event('middle', 'retry'),
      event('alpha', 'retry', 'rook', `${night}T08:00:00+05:30`),
      event('failed', 'fail'),
      event('Zulu'),
      event('alpha', 'retry', 'rook', `${night}T09:00:00+05:30`),
      event('middle'),
    ]);
  }

  it.each(endpoints)('%s serves an existing night with 200', async (endpoint) => {
    await writeNight([event('single-job')]);
    const response = await app().request(endpoint);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(
      endpoint.startsWith('/api/') ? 'application/json' : 'text/html',
    );
    expect(await response.text()).toContain('single-job');
  });

  it.each(endpoints)('%s returns 404 for a missing night', async (endpoint) => {
    const response = await app().request(endpoint);

    expect(response.status).toBe(404);
  });

  it.each(endpoints)('%s serves an empty night', async (endpoint) => {
    await writeNight([]);
    const response = await app().request(endpoint);

    expect(response.status).toBe(200);
    if (endpoint.startsWith('/api/')) {
      expect(await response.json()).toEqual({
        kind: 'found',
        night,
        rows: [],
        badLines: 0,
        counts: { ok: 0, retry: 0, fail: 0 },
      } satisfies ReadNightResult);
    } else {
      const html = await response.text();
      expect(text(html)).toMatch(/nothing ran/i);
      for (const { cells } of tableRows(html)) {
        expect(cells).toHaveLength(1);
        expect(cells[0]).toMatch(/^nothing ran$/i);
      }
    }
  });

  const invalidLines = [
    '{not json',
    'null',
    '[]',
    '{}',
    JSON.stringify({ at: `${night}T12:00:00+02:00`, job: 'missing-owner', status: 'ok' }),
    event('invalid-status', 'unknown'),
    JSON.stringify({ at: `${night}T12:00:00+02:00`, job: 'invalid-owner', status: 'ok', owner: 42 }),
    JSON.stringify({ at: `${night}T12:00:00+02:00`, job: 42, status: 'ok', owner: null }),
    event('invalid-time', 'ok', null, 'not-a-time'),
  ];

  it.each(endpoints)('%s counts malformed lines while retaining valid jobs', async (endpoint) => {
    await writeNight([invalidLines[0], '', '   ', event('valid-job'), ...invalidLines.slice(1)]);
    const response = await app().request(endpoint);

    expect(response.status).toBe(200);
    if (endpoint.startsWith('/api/')) {
      const digest = await response.json();
      expect(digest).toMatchObject({
        kind: 'found',
        night,
        badLines: invalidLines.length,
        counts: { ok: 1, retry: 0, fail: 0 },
      });
      expect(digest.rows.map((row: DigestRow) => row.job)).toEqual(['valid-job']);
    } else {
      const html = await response.text();
      expect(tableRows(html).map(({ cells }) => cells[0])).toEqual(['valid-job']);
      expect(text(html)).toMatch(new RegExp(
        `(?:\\b${invalidLines.length}\\s+(?:bad|invalid|malformed|unreadable|skipped)\\b|\\b(?:bad|invalid|malformed|unreadable|skipped)[^\\d]*\\b${invalidLines.length}\\b)`,
        'i',
      ));
    }
  });

  it('serves exactly the same jobs in string-comparison order in HTML and JSON', async () => {
    await writeDisplayNight();
    const server = app();
    const [page, api] = await Promise.all([
      server.request(`/digest/${night}`),
      server.request(`/api/digest/${night}`),
    ]);

    expect(page.status).toBe(200);
    expect(api.status).toBe(200);
    const digest = await api.json();
    const jobs = digest.rows.map((row: DigestRow) => row.job);
    expect(jobs).toEqual(['Zulu', 'alpha', 'failed', 'middle']);
    expect(tableRows(await page.text()).map(({ cells }) => cells[0])).toEqual(jobs);
    expect(digest.counts).toEqual({ ok: 3, retry: 5, fail: 2 });
  });

  it('shows null owners as an em dash and preserves original timestamp offsets', async () => {
    await writeDisplayNight();
    const server = app();
    const page = await server.request(`/digest/${night}`);
    const api = await server.request(`/api/digest/${night}`);

    expect(page.status).toBe(200);
    expect(api.status).toBe(200);
    const row = tableRows(await page.text()).find(({ cells }) => cells[0] === 'alpha');
    expect(row).toBeDefined();
    expect(row!.cells).toContain('—');
    expect(text(row!.markup)).toContain(`${night}T07:00:00+05:30`);
    expect(text(row!.markup)).toContain(`${night}T01:00:00-03:00`);
    const digest = await api.json();
    expect(digest.rows.find((entry: DigestRow) => entry.job === 'alpha')).toMatchObject({
      owner: null,
      runs: 4,
      retries: 3,
      firstAt: `${night}T07:00:00+05:30`,
      lastAt: `${night}T01:00:00-03:00`,
    });
  });

  it('warns for three retries and every failure, including a failure followed by success', async () => {
    await writeDisplayNight();
    const server = app();
    const page = await server.request(`/digest/${night}`);
    const api = await server.request(`/api/digest/${night}`);

    expect(page.status).toBe(200);
    expect(api.status).toBe(200);
    const rows = tableRows(await page.text());
    for (const job of ['alpha', 'failed', 'Zulu']) {
      const row = rows.find(({ cells }) => cells[0] === job);
      expect(row, job).toBeDefined();
      expect(hasWarning(row!.markup), job).toBe(true);
    }
    const ordinary = rows.find(({ cells }) => cells[0] === 'middle');
    expect(ordinary).toBeDefined();
    expect(hasWarning(ordinary!.markup)).toBe(false);
    const digest = await api.json();
    expect(digest.rows.find((row: DigestRow) => row.job === 'Zulu')).toMatchObject({
      lastStatus: 'ok',
      lastError: 'temporary outage',
      counts: { ok: 1, retry: 0, fail: 1 },
    });
  });
});
