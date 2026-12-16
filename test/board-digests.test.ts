import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import * as reader from '../src/digest/reader.js';
import { nightsOnDisk, readStatus } from '../src/status.js';

vi.mock('../src/heartbeat.js', () => ({
  lastBeat: () => ({ at: '2026-10-29T06:00:00+01:00', pid: 123, laneId: 'lane-07' }),
}));

const config = {
  adapter: 'shim',
  installed: '2026-10-29T14:06:00+01:00',
  beatEverySeconds: 60,
  runsDir: 'runs',
};
const scratchDirs: string[] = [];

function scratchDir(): string {
  const dir = mkdtempSync(join(process.cwd(), '.board-test-'));
  scratchDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('board digest links', () => {
  it('links both read-only fixture nights with per-event counts, newest first', async () => {
    vi.stubEnv('LANE_MARKER', 'BOARD-DIGEST-TEST');
    const response = await createApp(config).request('/');
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain(
      '<a href="/digest/2026-10-28">2026-10-28</a> · ok 10 / retry 4 / fail 1',
    );
    expect(html).toContain(
      '<a href="/digest/2026-10-27">2026-10-27</a> · ok 7 / retry 0 / fail 0',
    );
    expect(html.indexOf('/digest/2026-10-28')).toBeLessThan(html.indexOf('/digest/2026-10-27'));
    expect(html).toContain('BOARD-DIGEST-TEST');
    expect(html).toContain('shim');
    expect(html).toContain('2026-10-29T14:06:00+01:00');
    expect(html).toContain('2026-10-29T06:00:00+01:00 · pid 123');
    expect(html).not.toContain('<script');
  });

  it('uses shared-reader counts despite null owners and malformed lines', () => {
    const read = vi.spyOn(reader, 'readNight');
    expect(readStatus(config).nights).toEqual([
      { night: '2026-10-28', counts: { ok: 10, retry: 4, fail: 1 } },
      { night: '2026-10-27', counts: { ok: 7, retry: 0, fail: 0 } },
    ]);
    expect(read).toHaveBeenCalledWith('runs', '2026-10-28');
    expect(read).toHaveBeenCalledWith('runs', '2026-10-27');
  });

  it('ignores invalid filenames, impossible dates, and directories named as nights', () => {
    const runsDir = scratchDir();
    for (const name of [
      '2026-10-28.jsonl', '2024-02-29.jsonl', '2026-02-29.jsonl',
      '2026-13-01.jsonl', '2026-10-32.jsonl', '2026-1-01.jsonl',
      'not-a-night.jsonl', '2026-10-27.jsonl.bak',
    ]) writeFileSync(join(runsDir, name), '');
    mkdirSync(join(runsDir, '2026-10-29.jsonl'));

    expect(nightsOnDisk(runsDir)).toEqual(['2026-10-28', '2024-02-29']);
    expect(readStatus({ ...config, runsDir }).nights).toEqual([
      { night: '2026-10-28', counts: { ok: 0, retry: 0, fail: 0 } },
      { night: '2024-02-29', counts: { ok: 0, retry: 0, fail: 0 } },
    ]);
  });

  it('preserves the empty-board message for a missing runs directory', async () => {
    const runsDir = join(scratchDir(), 'missing');
    const response = await createApp({ ...config, runsDir }).request('/');
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('nothing in runs/');
  });

  it('does not swallow unexpected directory or reader errors', () => {
    const notDirectory = join(scratchDir(), 'file');
    writeFileSync(notDirectory, '');
    expect(() => nightsOnDisk(notDirectory)).toThrow();

    const error = new Error('read access denied');
    vi.spyOn(reader, 'readNight').mockImplementation(() => { throw error; });
    expect(() => readStatus(config)).toThrow(error);
  });

  it('omits a night removed between listing and reading', () => {
    vi.spyOn(reader, 'readNight').mockImplementation((_runsDir: string, night: string) => ({ kind: 'missing', night }));
    expect(readStatus(config).nights).toEqual([]);
  });
});
