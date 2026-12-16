import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readNight } from '../src/digest/reader.js';

const night = '2026-10-28';
const directories: string[] = [];

function runsDir(contents?: string): string {
  const directory = mkdtempSync(join(process.cwd(), '.reader-test-'));
  directories.push(directory);
  if (contents !== undefined) writeFileSync(join(directory, `${night}.jsonl`), contents);
  return directory;
}

function event(overrides: Record<string, unknown> = {}) {
  return { at: '2026-10-29T01:00:00+01:00', job: 'lane/sync', status: 'ok', owner: 'rook', ...overrides };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('readNight', () => {
  it('reads the real night without changing it', () => {
    const file = join(process.cwd(), 'runs', `${night}.jsonl`);
    const before = readFileSync(file);
    const result = readNight('runs', night);
    expect(result).toEqual({
      kind: 'found',
      night,
      badLines: 1,
      counts: { ok: 10, retry: 4, fail: 1 },
      rows: [
        {
          job: 'digest/render', owner: null, runs: 1, retries: 0,
          counts: { ok: 1, retry: 0, fail: 0 }, lastStatus: 'ok', lastError: null,
          firstAt: '2026-10-29T05:41:09+01:00', lastAt: '2026-10-29T05:41:09+01:00',
        },
        {
          job: 'fixtures/refresh', owner: 'rook', runs: 4, retries: 3,
          counts: { ok: 1, retry: 3, fail: 0 }, lastStatus: 'ok', lastError: 'upstream 503',
          firstAt: '2026-10-29T01:30:00+01:00', lastAt: '2026-10-29T01:37:00+01:00',
        },
        {
          job: 'lane/sync', owner: 'rook', runs: 8, retries: 1,
          counts: { ok: 7, retry: 1, fail: 0 }, lastStatus: 'ok', lastError: 'lock held',
          firstAt: '2026-10-28T23:00:06+01:00', lastAt: '2026-10-29T05:00:04+01:00',
        },
        {
          job: 'notes/backup', owner: 'lane-07', runs: 1, retries: 0,
          counts: { ok: 0, retry: 0, fail: 1 }, lastStatus: 'fail', lastError: 'quota exceeded',
          firstAt: '2026-10-29T04:00:01+01:00', lastAt: '2026-10-29T04:00:01+01:00',
        },
        {
          job: 'rig/rotate-logs', owner: 'lane-07', runs: 1, retries: 0,
          counts: { ok: 1, retry: 0, fail: 0 }, lastStatus: 'ok', lastError: null,
          firstAt: '2026-10-28T23:00:02+01:00', lastAt: '2026-10-28T23:00:02+01:00',
        },
      ],
    });
    expect(readFileSync(file)).toEqual(before);
  });

  it('distinguishes missing files and missing directories from an empty night', () => {
    const directory = runsDir();
    expect(readNight(directory, night)).toEqual({ kind: 'missing', night });
    expect(readNight(join(directory, 'absent'), night)).toEqual({ kind: 'missing', night });
    writeFileSync(join(directory, `${night}.jsonl`), '');
    expect(readNight(directory, night)).toEqual({
      kind: 'found', night, rows: [], badLines: 0, counts: { ok: 0, retry: 0, fail: 0 },
    });
  });

  it.each(['../2026-10-28', '/2026-10-28', '2026-1-01', '2026-02-29', '2026-13-01', '2026-10-28.jsonl', '2026-10-28\0', ''])(
    'rejects invalid night %j before reading a path',
    (invalid) => {
      const directory = runsDir('');
      const notADirectory = join(directory, `${night}.jsonl`);
      expect(readNight(notADirectory, invalid)).toEqual({ kind: 'missing', night: invalid });
    },
  );

  it('propagates filesystem failures other than ENOENT', () => {
    const directory = runsDir();
    mkdirSync(join(directory, `${night}.jsonl`));
    expect(() => readNight(directory, night)).toThrow();
    const file = join(directory, 'not-a-directory');
    writeFileSync(file, '');
    expect(() => readNight(file, night)).toThrow();
  });

  it('counts malformed JSON and invalid shapes while ignoring blank lines', () => {
    const invalid = [
      null, [], {}, 1, 'text',
      event({ at: null }), event({ at: 'not-a-time' }),
      event({ at: '2026-02-30T01:00:00Z' }), event({ at: '2026-10-29T25:00:00Z' }),
      event({ at: '2026-10-29T01:00:00' }), event({ job: 1 }), event({ job: '  ' }),
      event({ status: 'pending' }), event({ owner: false }), event({ error: null }),
      event({ error: 1 }),
      { at: event().at, job: 'missing-owner', status: 'ok' },
    ];
    const contents = [' \t', '{broken', ...invalid.map((value) => JSON.stringify(value)), '', JSON.stringify(event({ owner: null })), ''].join('\r\n');
    expect(readNight(runsDir(contents), night)).toMatchObject({
      kind: 'found', badLines: invalid.length + 1,
      rows: [{ job: 'lane/sync', owner: null, runs: 1, lastError: null }],
      counts: { ok: 1, retry: 0, fail: 0 },
    });
  });

  it('distinguishes an all-bad night from an empty night', () => {
    expect(readNight(runsDir('broken\nnull\n'), night)).toEqual({
      kind: 'found', night, rows: [], badLines: 2, counts: { ok: 0, retry: 0, fail: 0 },
    });
  });

  it('aggregates by instant, preserving offsets, latest owner, and latest supplied error', () => {
    const events = [
      event({ at: '2026-10-29T01:30:00Z', owner: null }),
      event({ at: '2026-10-29T02:00:00+02:00', status: 'retry', error: 'first' }),
      event({ at: '2026-10-29T01:00:00Z', owner: 'new', status: 'fail', error: 'latest' }),
      event({ at: '2026-10-29T00:30:00Z', owner: 'middle', status: 'retry' }),
    ];
    expect(readNight(runsDir(events.map((value) => JSON.stringify(value)).join('\n')), night)).toEqual({
      kind: 'found', night, badLines: 0, counts: { ok: 1, retry: 2, fail: 1 },
      rows: [{
        job: 'lane/sync', owner: null, runs: 4, retries: 2,
        counts: { ok: 1, retry: 2, fail: 1 }, lastStatus: 'ok', lastError: 'latest',
        firstAt: '2026-10-29T02:00:00+02:00', lastAt: '2026-10-29T01:30:00Z',
      }],
    });
  });

  it('breaks equal-instant ties in file order and accepts an empty supplied error', () => {
    const events = [
      event({ at: '2026-10-29T01:00:00+01:00', status: 'fail', error: 'old' }),
      event({ at: '2026-10-29T00:00:00Z', owner: null, error: '' }),
    ];
    expect(readNight(runsDir(events.map((value) => JSON.stringify(value)).join('\n')), night)).toMatchObject({
      kind: 'found',
      rows: [{
        owner: null, runs: 2, lastStatus: 'ok', lastError: '',
        firstAt: events[0].at, lastAt: events[1].at,
      }],
    });
  });

  it('sorts jobs in ordinal order and handles object-prototype names independently', () => {
    const jobs = ['ä', 'a', 'Z', '__proto__', 'constructor'];
    const result = readNight(runsDir(jobs.map((job) => JSON.stringify(event({ job }))).join('\n')), night);
    expect(result.kind).toBe('found');
    if (result.kind !== 'found') throw new Error('Expected fixture night');
    expect(result.rows.map((row) => row.job)).toEqual(['Z', '__proto__', 'a', 'constructor', 'ä']);
    expect(result.rows.every((row) => row.runs === 1)).toBe(true);
    expect(result.counts).toEqual({ ok: 5, retry: 0, fail: 0 });
  });

  it('accepts a leap-day night and fractional timestamps', () => {
    const directory = runsDir();
    writeFileSync(join(directory, '2028-02-29.jsonl'), JSON.stringify(event({ at: '2028-02-29T23:59:59.123-05:30' })));
    expect(readNight(directory, '2028-02-29')).toMatchObject({
      kind: 'found', badLines: 0, rows: [{ firstAt: '2028-02-29T23:59:59.123-05:30' }],
    });
  });
});
