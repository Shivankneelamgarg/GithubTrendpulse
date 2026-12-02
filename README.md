# TrendPulse ⚡

**Spot fast-accelerating new GitHub repos early, from your browser or from your AI agent.**

[**Live dashboard**](https://shivankneelamgarg.github.io/GithubTrendpulse/) · [RSS feed](https://shivankneelamgarg.github.io/GithubTrendpulse/feed.xml) · [MCP server](mcp/)

```bash
npx -y trendpulse-mcp      # give Claude / Cursor / Codex a GitHub breakout radar
```

![TrendPulse dashboard](preview.png)

> TrendPulse is an independent tool. It is not affiliated with or endorsed by GitHub, Inc. It uses the public GitHub REST API.

## What it does

- **Star velocity and acceleration.** A scheduled GitHub Action snapshots star counts of repos created in the last 14 days every 2 hours. TrendPulse ranks them by how fast they gain stars *now*, and whether that speed is rising or falling.
- **Shadow radar.** Flags small repos (under 500 stars) that are gaining 5+ stars an hour, before they show up anywhere else.
- **Trajectory sparklines.** Every repo shows its recent star curve and a tag: `ACCELERATING`, `STEADY`, `COOLING` or `NEW_SIGNAL`.
- **Filters.** Language, category (AI, agents, MCP, devtools, automation, security, finance, UI), search, sort, shadow-only.
- **MCP server.** Ask your agent "what AI agent repos are breaking out this week?" and get live answers.
- **RSS feed and README badges.** Follow breakouts in any reader, and let repo owners show off their rank.
- **No token needed.** Visitors never enter a GitHub token. Data comes from static snapshots on GitHub Pages.

## Use it from an AI agent (MCP)

Claude Desktop / Cursor (`mcpServers` config):

```json
{
  "mcpServers": {
    "trendpulse": { "command": "npx", "args": ["-y", "trendpulse-mcp"] }
  }
}
```

Claude Code:

```bash
claude mcp add trendpulse -- npx -y trendpulse-mcp
```

Tools: `get_breakouts`, `get_repo_trajectory`, `explain_why_trending`. See [mcp/README.md](mcp/README.md).

## Add a badge to your repo

If your repo is in the top 100, click **BADGE** next to it on the dashboard to copy the markdown. It looks like this:

```markdown
[![TrendPulse](https://img.shields.io/endpoint?url=https%3A%2F%2Fshivankneelamgarg.github.io%2FGithubTrendpulse%2Fdata%2Fbadges%2FOWNER__REPO.json)](https://shivankneelamgarg.github.io/GithubTrendpulse/)
```

## How the score works

| Metric | Meaning |
| --- | --- |
| Velocity | Stars per hour over the last tracked window (up to 6h). Repos seen only once use their lifetime average. |
| Acceleration | Change in velocity per hour, comparing the last window with the one before it. |
| 24h | Stars gained in the last 24 hours, once we have that much history. |
| Pulse | velocity × log10(stars) × acceleration boost (0.5–2×) × youth boost (up to 1.5× for repos under 3 days old). |

## How it works

```
GitHub Action (every 2h) → scripts/collect.mjs → data/latest.json, data/history.json,
                                                   data/badges/*.json, feed.xml
GitHub Pages → index.html + app.js read data/latest.json
trendpulse-mcp → reads the same latest.json over HTTPS
```

If the snapshot is missing, the dashboard falls back to a single token-free call to the GitHub search API.

## Run it yourself

1. Fork the repo and enable **GitHub Pages** (Settings → Pages → deploy from `main`, root).
2. In **Settings → Actions → General**, set workflow permissions to **Read and write**.
3. Run **Actions → Collect trend data → Run workflow** once. After that it runs every 2 hours.

Local preview:

```bash
node scripts/collect.mjs          # optional: GITHUB_TOKEN=... for higher limits
python3 -m http.server 8000       # open http://localhost:8000
```

## Contributing

Issues and PRs are welcome: [open an issue](https://github.com/shivankneelamgarg/GithubTrendpulse/issues).

## License

MIT. See [LICENSE](LICENSE).
