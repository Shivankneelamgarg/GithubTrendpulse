# trendpulse-mcp

An MCP server that gives AI agents a radar for breakout GitHub repositories. It reads the public [TrendPulse](https://shivankneelamgarg.github.io/GithubTrendpulse/) snapshot, which is refreshed every 2 hours, so it needs no token.

## Install

Claude Desktop / Cursor:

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

## Tools

| Tool | What it does |
| --- | --- |
| `get_breakouts` | New repos (last ~14 days) ranked by momentum. Filters: `language`, `topic`, `sort` (pulse, velocity, acceleration, stars, newest), `shadow_only`, `limit`. |
| `get_repo_trajectory` | Star history, velocity and acceleration for one repo. Falls back to lifetime numbers for older repos. |
| `explain_why_trending` | Momentum, topics, latest release, commits in the last 7 days and a README excerpt, so the agent can explain the spike. |

Example prompts:

- "What AI agent repos are breaking out this week?"
- "Show me small Rust repos that are spiking."
- "Why is xcl-dev/xcl trending?"

## Environment variables (optional)

| Variable | Purpose |
| --- | --- |
| `GITHUB_TOKEN` | Raises GitHub API limits for `get_repo_trajectory` and `explain_why_trending`. A fine-grained token with no extra permissions is enough. |
| `TRENDPULSE_DATA_URL` | Point at your own fork's `data/latest.json` (or a `file://` path). |

## License

MIT
