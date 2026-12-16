export type RunStatus = 'ok' | 'retry' | 'fail';

// Counts valid events, not jobs or their final statuses.
export type StatusCounts = Record<RunStatus, number>;

export type DigestRow = {
  job: string;
  // From the latest event, including an explicit null owner.
  owner: string | null;
  // All valid events for this job, including retries and failures.
  runs: number;
  retries: number;
  counts: StatusCounts;
  lastStatus: RunStatus;
  // Most recent supplied error, retained even after a later successful event.
  lastError: string | null;
  // Earliest/latest instants; keep the original timestamp strings and offsets.
  firstAt: string;
  lastAt: string;
};

export type NightDigest = {
  night: string;
  // Ascending job order using string comparison, independent of host locale.
  rows: DigestRow[];
  // Nonblank lines with invalid JSON or an invalid event shape.
  badLines: number;
  counts: StatusCounts;
};

export type ReadNightResult =
  | { kind: 'missing'; night: string }
  // Empty files have no rows, no bad lines, and zero counts. An all-bad file
  // still has no rows but has a nonzero badLines count.
  | ({ kind: 'found' } & NightDigest);

// Synchronously read runsDir/<night>.jsonl (night: YYYY-MM-DD), without writes.
// Events are ordered by instant; equal instants retain their file order.
// Missing files return kind: 'missing'; other I/O errors propagate.
// The implementation will be exported as readNight from ./reader.js.
export type ReadNight = (runsDir: string, night: string) => ReadNightResult;
