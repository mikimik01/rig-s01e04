# rig

Keeps a lane's lights on while nobody is in it: a heartbeat every minute, a status board, and
a morning digest of what ran overnight.

```sh
cp .env.example .env   # set LANE_MARKER
pnpm install
pnpm dev               # http://localhost:8787
```

Working on it with an agent: start at [AGENTS.md](AGENTS.md).

The status board links every night to `/digest/:night`. Agents can read the same sorted
rows at `/api/digest/:night`, including event counts and the number of malformed log lines.
Missing nights return 404; empty nights display "nothing ran".

## Review preview

The manually triggered `Publish review preview` workflow exports the sample digest as a
self-contained HTML file and deploys it to GitHub Pages. Enable workflow-based Pages and
set the repository variable `LANE_MARKER` before the marked review deployment. Select
`include_marker` only after the owner approves publication.

After review and separate owner approval, run the same workflow with `include_marker`
disabled to replace the page at the same URL with the "no marker set" banner. The HTML
is never committed, and the intermediate deployment artifact is deleted after deployment.
Disable GitHub Pages to withdraw the site.

GitHub Copilot loads `plan-to-issues` through `.github/skills/plan-to-issues`, a symlink to
the shared source in `.agents/skills/`. Edit the shared source, not a separate copy.
