import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { DigestRow, NightDigest } from '../src/digest/types.js';
import { DigestPage } from '../src/views/digest.js';
import { Layout } from '../src/views/layout.js';

const row: DigestRow = {
  job: 'zebra',
  owner: null,
  runs: 5,
  retries: 3,
  counts: { ok: 1, retry: 3, fail: 1 },
  lastStatus: 'ok',
  lastError: '<failed>',
  firstAt: '2026-10-28T01:00:00+02:00',
  lastAt: '2026-10-28T02:00:00-03:00',
};

async function render(rows: DigestRow[], badLines = 0) {
  const digest: NightDigest = {
    night: '2026-10-28',
    rows,
    badLines,
    counts: { ok: 0, retry: 0, fail: 0 },
  };
  const app = new Hono();
  app.get('/', (c) => c.html(
    <Layout title="digest" lane={{ id: 'test-lane', marker: 'test-marker' }}>
      <DigestPage digest={digest} />
    </Layout>,
  ));
  return (await app.request('/')).text();
}

describe('digest view', () => {
  it('renders a sorted, self-contained table without changing the source order or offsets', async () => {
    const rows = [row, { ...row, job: 'Alpha', lastError: null }];
    const html = await render(rows, 1);
    expect(html.match(/<table>/g)).toHaveLength(1);
    expect(html.indexOf('Alpha')).toBeLessThan(html.indexOf('zebra'));
    expect(rows[0].job).toBe('zebra');
    expect(html).toContain('test-marker');
    expect(html).toContain('<style>');
    expect(html).not.toMatch(/<script|<link|<img/);
    expect(html).toContain('<td>—</td>');
    expect(html).toContain('&lt;failed&gt;');
    expect(html).toContain(row.firstAt);
    expect(html).toContain(row.lastAt);
    expect(html).toContain('bad lines: 1');
  });

  it('marks three retries and a failure even after a later success', async () => {
    const html = await render([row]);
    expect(html).toContain('<td class="warn">3</td>');
    expect(html).toContain('<td class="warn">1</td>');
    expect(html).toContain('<td>ok</td>');
    const quiet = await render([{ ...row, retries: 2, counts: { ok: 1, retry: 2, fail: 0 } }]);
    expect(quiet).not.toContain('class="warn"');
  });

  it('shows an empty night and its bad-line count', async () => {
    const html = await render([], 2);
    expect(html).toContain('nothing ran');
    expect(html).toContain('bad lines: 2');
  });
});
