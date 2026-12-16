# TrendPulse

**Find new GitHub repos taking off while they’re still small.**

TrendPulse ranks repos created in the last 14 days by how fast they’re gaining stars. See which projects are picking up momentum and how their star counts have changed. The dashboard opens without an account or GitHub token.

[**See what’s gaining stars now →**](https://shivankneelamgarg.github.io/GithubTrendpulse/) · [RSS feed](https://shivankneelamgarg.github.io/GithubTrendpulse/feed.xml) · [MCP for AI agents](#use-it-from-an-ai-agent-mcp)

![TrendPulse dashboard showing new GitHub repos and their recent star growth](preview.png)

## A breakout TrendPulse tracked

[Fast-RUA](https://github.com/roboterax/Fast-RUA), a real-time robot-use agent, had **166 stars** when TrendPulse recorded it on **7 December 2026**. By the **9 December** snapshot it had **421 stars**, a gain of **255** across those readings.

| TrendPulse snapshot (IST) | GitHub stars |
| --- | ---: |
| 7 Dec 2026, 6:40 pm | 166 |
| 9 Dec 2026, 8:15 pm | 421 |

That same 9 December snapshot ranked iDroid #1, MRNote #5 and SleepyToken #15. Rankings change as new snapshots come in.

## What you can do

- **Find small repos gaining momentum.** Turn on Shadow Radar for repos under 500 stars gaining at least 5 stars an hour.
- **See the trend behind the rank.** Check stars per hour and recent star history, then filter by language or category.
- **Follow discoveries your way.** Use the dashboard, subscribe in an RSS reader, or ask your AI agent, “Which open-source AI tools are picking up stars today?”

The collector is scheduled hourly on GitHub Actions. Check the dashboard’s snapshot timestamp for the latest successful update.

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
| Velocity | Stars per hour over the last tracked window (about 6h, longer if collector runs were missed; the label shows the real span). Repos seen only once use their lifetime average. |
| Acceleration | Change in velocity per hour, comparing the last window with the one before it. |
| 24h | Stars gained in the last 24 hours, once we have that much history. |
| Pulse | velocity × log10(stars) × acceleration boost (0.5–2×) × youth boost (up to 1.5× for repos under 3 days old). |

## How it works

```
Scheduled GitHub Action → scripts/collect.mjs → data/latest.json, data/history.json,
                                                   data/badges/*.json, feed.xml
GitHub Pages → index.html + app.js read data/latest.json
trendpulse-mcp → reads the same latest.json over HTTPS
```

If the snapshot is missing, the dashboard falls back to a single token-free call to the GitHub search API.

## Run it yourself

1. Fork the repo and enable **GitHub Actions** on the fork.
2. Under **Settings → Pages**, select **GitHub Actions** as the source.
3. Run **Actions → Collect trend data and deploy → Run workflow**. Enable scheduled runs on the fork if you want automatic updates.

Local preview:

```bash
node scripts/collect.mjs          # optional: GITHUB_TOKEN=... for higher limits
python3 -m http.server 8000       # open http://localhost:8000
```

## Contributing

Issues and PRs are welcome: [open an issue](https://github.com/shivankneelamgarg/GithubTrendpulse/issues).

## License

MIT. See [LICENSE](LICENSE).

TrendPulse is an independent project that uses the public GitHub REST API.
