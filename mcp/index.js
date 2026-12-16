#!/usr/bin/env node
/**
 * trendpulse-mcp: an MCP server that gives AI agents a radar for breakout GitHub repositories.
 * Data comes from the public TrendPulse snapshot (refreshed every ~2h by GitHub Actions),
 * so no token is required. Set GITHUB_TOKEN to raise GitHub API limits for repo deep-dives.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const DATA_URL = process.env.TRENDPULSE_DATA_URL
  || 'https://shivankneelamgarg.github.io/GithubTrendpulse/data/latest.json';
const TOKEN = process.env.GITHUB_TOKEN || '';
const CACHE_MS = 10 * 60 * 1000;
const UA = 'trendpulse-mcp/1.0';

let cache = { at: 0, data: null };

async function getSnapshot() {
  if (cache.data && Date.now() - cache.at < CACHE_MS) return cache.data;
  if (DATA_URL.startsWith('file://')) {
    const { readFile } = await import('node:fs/promises');
    cache = { at: Date.now(), data: JSON.parse(await readFile(new URL(DATA_URL), 'utf8')) };
    return cache.data;
  }
  const res = await fetch(DATA_URL, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Could not load TrendPulse snapshot (${res.status}) from ${DATA_URL}`);
  cache = { at: Date.now(), data: await res.json() };
  return cache.data;
}

async function gh(path, accept = 'application/vnd.github+json') {
  const headers = { Accept: accept, 'User-Agent': UA };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (res.status === 404) return null;
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
    throw new Error('GitHub API rate limit hit. Set GITHUB_TOKEN in the MCP server env to raise it.');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub API ${res.status} for ${path}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  return accept.includes('raw') ? res.text() : res.json();
}

function ageText(hours) {
  return hours < 48 ? `${Math.round(hours)}h` : `${(hours / 24).toFixed(1)}d`;
}

function summarize(r, rank) {
  const accel = r.acceleration === null || r.acceleration === undefined ? 'n/a (not enough history)' : `${r.acceleration > 0 ? '+' : ''}${r.acceleration} ★/hr per hr`;
  return [
    `${rank ? `#${rank} ` : ''}${r.full_name}${r.shadow ? '  [SHADOW: <500★ and spiking]' : ''}`,
    `  ${r.description || '(no description)'}`,
    `  ${r.stars}★ | velocity ${r.velocity} ★/hr (${r.velocityBasis || 'lifetime'}) | accel ${accel} | ${r.trajectory}`,
    `  ${r.delta24h !== null && r.delta24h !== undefined ? `+${r.delta24h} in 24h | ` : ''}age ${ageText(r.ageHours)} | ${r.language || 'unknown lang'}${(r.categories || []).length ? ' | ' + r.categories.join(', ') : ''}`,
    `  pulse ${r.pulse} | ${r.html_url}`
  ].join('\n');
}

function normalizeRepo(input) {
  const m = String(input).trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').match(/^([\w.-]+)\/([\w.-]+)/);
  if (!m) throw new Error('Repo must look like "owner/name" or a github.com URL.');
  return `${m[1]}/${m[2]}`;
}

function text(t) { return { content: [{ type: 'text', text: t }] }; }

const server = new McpServer({ name: 'trendpulse', version: '1.0.0' });

server.registerTool('get_breakouts', {
  title: 'Get breakout GitHub repos',
  description: 'List new GitHub repositories (created in the last ~14 days) ranked by TrendPulse momentum. Use this to find what is blowing up right now, optionally filtered by language or topic.',
  inputSchema: {
    language: z.string().optional().describe('Programming language, e.g. "python", "rust", "typescript"'),
    topic: z.string().optional().describe('Category or topic: ai, agents, mcp, devtools, automation, security, finance, ui, or any GitHub topic'),
    sort: z.enum(['pulse', 'velocity', 'acceleration', 'stars', 'newest']).optional().describe('Ranking (default pulse)'),
    shadow_only: z.boolean().optional().describe('Only small repos (<500 stars) that are spiking'),
    limit: z.number().int().min(1).max(50).optional().describe('How many to return (default 10)')
  },
  annotations: { readOnlyHint: true, openWorldHint: true }
}, async ({ language, topic, sort = 'pulse', shadow_only = false, limit = 10 }) => {
  const snap = await getSnapshot();
  const lang = language?.toLowerCase();
  const top = topic?.toLowerCase();
  const key = {
    pulse: r => r.pulse, velocity: r => r.velocity, stars: r => r.stars,
    acceleration: r => r.acceleration ?? -Infinity, newest: r => Date.parse(r.created_at)
  }[sort];
  const list = snap.repos
    .filter(r => (!lang || (r.language || '').toLowerCase() === lang)
      && (!top || (r.categories || []).includes(top) || (r.topics || []).some(t => t.includes(top)))
      && (!shadow_only || r.shadow))
    .sort((a, b) => key(b) - key(a))
    .slice(0, limit);
  const header = `TrendPulse snapshot from ${snap.generatedAt} (${snap.tracked || snap.count} repos tracked). Sorted by ${sort}.`;
  if (!list.length) return text(`${header}\nNo repos match those filters.`);
  return text(`${header}\n\n${list.map((r, i) => summarize(r, i + 1)).join('\n\n')}`);
});

server.registerTool('get_repo_trajectory', {
  title: 'Get a repo\'s star trajectory',
  description: 'Show star history, velocity and acceleration for one repository. Works for any public repo; repos outside the TrendPulse window get lifetime numbers from the GitHub API.',
  inputSchema: { repo: z.string().describe('"owner/name" or a github.com URL') },
  annotations: { readOnlyHint: true, openWorldHint: true }
}, async ({ repo }) => {
  const name = normalizeRepo(repo);
  const snap = await getSnapshot();
  const idx = snap.repos.findIndex(r => r.full_name.toLowerCase() === name.toLowerCase());
  if (idx >= 0) {
    const r = snap.repos[idx];
    const hist = (r.history || []).map(([t, s]) => `  ${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC  ${s}★`).join('\n');
    return text(`${summarize(r, idx + 1)}\n\nStar history (snapshots):\n${hist || '  (only one snapshot so far)'}`);
  }
  const g = await gh(`/repos/${name}`);
  if (!g) return text(`Repository ${name} not found.`);
  const ageH = Math.max((Date.now() - Date.parse(g.created_at)) / 36e5, 1);
  return text([
    `${g.full_name} is not in the current TrendPulse window (new repos only), so these are lifetime numbers:`,
    `  ${g.description || '(no description)'}`,
    `  ${g.stargazers_count}★ | ${g.forks_count} forks | created ${g.created_at.slice(0, 10)} (${ageText(ageH)} ago)`,
    `  lifetime velocity ${(g.stargazers_count / ageH).toFixed(2)} ★/hr | last push ${g.pushed_at}`,
    `  ${g.html_url}`
  ].join('\n'));
});

server.registerTool('explain_why_trending', {
  title: 'Explain why a repo is trending',
  description: 'Gather the facts needed to explain why a repository is gaining stars: momentum numbers, topics, latest release, recent commit activity and a README excerpt. Summarize the result for the user.',
  inputSchema: { repo: z.string().describe('"owner/name" or a github.com URL') },
  annotations: { readOnlyHint: true, openWorldHint: true }
}, async ({ repo }) => {
  const name = normalizeRepo(repo);
  const [meta, readme, release, commits, snap] = await Promise.all([
    gh(`/repos/${name}`),
    gh(`/repos/${name}/readme`, 'application/vnd.github.raw+json').catch(() => null),
    gh(`/repos/${name}/releases/latest`).catch(() => null),
    gh(`/repos/${name}/commits?since=${new Date(Date.now() - 7 * 864e5).toISOString()}&per_page=100`).catch(() => null),
    getSnapshot().catch(() => null)
  ]);
  if (!meta) return text(`Repository ${name} not found.`);
  const tracked = snap?.repos.find(r => r.full_name.toLowerCase() === name.toLowerCase());
  const excerpt = (readme || '').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').slice(0, 3000);
  return text([
    `FACTS FOR ${meta.full_name}`,
    tracked ? `Momentum: ${tracked.stars}★, ${tracked.velocity} ★/hr, trajectory ${tracked.trajectory}, pulse ${tracked.pulse}` : `Momentum: ${meta.stargazers_count}★ (not in the TrendPulse new-repo window)`,
    `Owner: ${meta.owner?.login} (${meta.owner?.type}) | Language: ${meta.language || 'n/a'} | Topics: ${(meta.topics || []).join(', ') || 'none'}`,
    `Created ${meta.created_at.slice(0, 10)} | forks ${meta.forks_count} | open issues ${meta.open_issues_count} | license ${meta.license?.spdx_id || 'none'}`,
    `Homepage: ${meta.homepage || 'none'}`,
    `Latest release: ${release ? `${release.tag_name} (${release.published_at?.slice(0, 10)})` : 'none'}`,
    `Commits in last 7 days: ${Array.isArray(commits) ? (commits.length === 100 ? '100+' : commits.length) : 'unknown'}`,
    '',
    'README EXCERPT:',
    excerpt || '(no README)'
  ].join('\n'));
});

const transport = new StdioServerTransport();
await server.connect(transport);
