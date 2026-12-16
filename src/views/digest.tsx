import type { NightDigest } from '../digest/types.js';

export function DigestPage({ digest }: { digest: NightDigest }) {
  const rows = [...digest.rows].sort((a, b) => a.job < b.job ? -1 : a.job > b.job ? 1 : 0);

  return (
    <>
      <h1>digest · {digest.night}</h1>
      <p class={digest.badLines > 0 ? 'warn' : 'mute'}>bad lines: {digest.badLines}</p>
      <table>
        <thead>
          <tr>
            <th scope="col">job</th>
            <th scope="col">owner</th>
            <th scope="col">runs</th>
            <th scope="col">retries</th>
            <th scope="col">fail events</th>
            <th scope="col">last status</th>
            <th scope="col">last error</th>
            <th scope="col">first time</th>
            <th scope="col">last time</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={9}>nothing ran</td></tr>
          ) : rows.map((row) => (
            <tr>
              <th scope="row">{row.job ?? '—'}</th>
              <td>{row.owner ?? '—'}</td>
              <td>{row.runs ?? '—'}</td>
              <td class={row.retries >= 3 ? 'warn' : undefined}>{row.retries ?? '—'}</td>
              <td class={row.counts.fail > 0 ? 'warn' : undefined}>{row.counts.fail ?? '—'}</td>
              <td class={row.lastStatus === 'fail' ? 'warn' : undefined}>{row.lastStatus ?? '—'}</td>
              <td>{row.lastError ?? '—'}</td>
              <td>{row.firstAt ?? '—'}</td>
              <td>{row.lastAt ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
