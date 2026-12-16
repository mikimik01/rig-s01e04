import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DigestRow, ReadNight, RunStatus, StatusCounts } from './types.js';

type RunEvent = {
  at: string;
  job: string;
  status: RunStatus;
  owner: string | null;
  error?: string;
};

function isNight(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value;
}

function isEvent(value: unknown): value is RunEvent {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return typeof event.at === 'string'
    && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(event.at)
    && isNight(event.at.slice(0, 10))
    && Number.isFinite(Date.parse(event.at))
    && typeof event.job === 'string'
    && event.job.trim().length > 0
    && (event.status === 'ok' || event.status === 'retry' || event.status === 'fail')
    && (typeof event.owner === 'string' || event.owner === null)
    && (!Object.hasOwn(event, 'error') || typeof event.error === 'string');
}

function emptyCounts(): StatusCounts {
  return { ok: 0, retry: 0, fail: 0 };
}

export const readNight: ReadNight = (runsDir, night) => {
  if (!isNight(night)) return { kind: 'missing', night };

  let contents: string;
  try {
    contents = readFileSync(join(runsDir, `${night}.jsonl`), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing', night };
    throw error;
  }

  const events: RunEvent[] = [];
  let badLines = 0;
  for (const line of contents.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      badLines++;
      continue;
    }
    if (isEvent(value)) events.push(value);
    else badLines++;
  }

  // Stable sorting preserves file order when two events have the same instant.
  events.sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
  const jobs = new Map<string, DigestRow>();
  const counts = emptyCounts();
  for (const event of events) {
    let row = jobs.get(event.job);
    if (!row) {
      row = {
        job: event.job,
        owner: event.owner,
        runs: 0,
        retries: 0,
        counts: emptyCounts(),
        lastStatus: event.status,
        lastError: null,
        firstAt: event.at,
        lastAt: event.at,
      };
      jobs.set(event.job, row);
    }
    row.owner = event.owner;
    row.runs++;
    if (event.status === 'retry') row.retries++;
    row.counts[event.status]++;
    counts[event.status]++;
    row.lastStatus = event.status;
    if (event.error !== undefined) row.lastError = event.error;
    row.lastAt = event.at;
  }

  const rows = [...jobs.values()].sort((left, right) => left.job < right.job ? -1 : left.job > right.job ? 1 : 0);
  return { kind: 'found', night, rows, badLines, counts };
};
