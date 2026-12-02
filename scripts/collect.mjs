#!/usr/bin/env node
/**
 * TrendPulse collector.
 * Runs on a schedule (GitHub Actions), snapshots star counts of fresh repos,
 * and writes static JSON + RSS + badge endpoints that the dashboard and MCP server read.
 * No dependencies. Node 18+.
 */
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'data');
const BADGES = path.join(DATA, 'badges');
const SITE_URL = process.env.TRENDPULSE_SITE_URL || 'https://shivankneelamgarg.github.io/GithubTrendpulse/';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

const WINDOW_DAYS = 14;          // repos created in the last N days are candidates
const HISTORY_DAYS = 7;          // keep this much star history per repo
const MAX_POINTS = 120;          // cap history points per repo
const MAX_OUTPUT = 300;          // repos published in latest.json
const LANGS = ['javascript', 'typescript', 'python', 'rust', 'go'];
const HOUR = 3600 * 1000;

const CATEGORY_RULES = [
  ['mcp', /\bmcp\b|model[- ]context[- ]protocol/i],
  ['agents', /\bagent(s|ic)?\b|autonomous|crew|swarm/i],
  ['ai', /\b(ai|llm|gpt|claude|gemini|llama|rag|ml|machine learning|diffusion|transformer|openai|anthropic)\b/i],
  ['finance', /\b(finance|trading|stock|crypto|defi|quant|portfolio)\b/i],
  ['automation', /\b(automation|workflow|n8n|bot|scraper|cron|pipeline)\b/i],
  ['ui', /\b(ui|ux|design system|component|tailwind|css|react|frontend)\b/i],
  ['security', /\b(security|pentest|exploit|vuln|privacy|osint)\b/i],
  ['devtools', /\b(cli|devtool|developer tool|terminal|editor|vscode|neovim|lint|compiler)\b/i]
];

// Spam / scam / adult filter. Matched against name, description and topics.
const BLOCK_PATTERNS = [
  /\b(nsfw|porn|hentai|nude|onlyfans|xxx|sex)\b/i,
  /\b(crack(ed)?|keygen|activator|serial key|license key|warez|pirat(ed|e))\b/i,
  /\b(cheat|aimbot|wallhack|esp hack|mod ?menu|injector|executor|exploit(s)? for roblox|spoofer|unlocker)\b/i,
  /\b(free download|download free|full version|premium free|giveaway|airdrop|free robux|free v-?bucks)\b/i,
  /-(x64|x86|win64|setup|installer|portable|download)$/i,
  /\b(pro|studio|premium)[- ]x64\b/i,
  /\b(windows x64|x64 portable|portable studio|keyless|download for (pc|windows))\b/i
];

/** SEO spam repeats the product name many times: "Foo, Foo Download, Foo Pro, Foo Setup". */
function isRepetitive(desc) {
  const parts = (desc || '').split(',').map(p => p.trim().toLowerCase()).filter(Boolean);
  if (parts.length < 4) return false;
  const head = parts[0].split(/\s+/).slice(0, 2).join(' ');
  return parts.filter(p => p.startsWith(head)).length >= 3;
}

async function loadBlocklist() {
  const list = await readJson(path.join(DATA, 'blocklist.json'), { repos: [], owners: [] });
  return {
    repos: new Set((list.repos || []).map(r => r.toLowerCase())),
    owners: new Set((list.owners || []).map(o => o.toLowerCase()))
  };
}

function isBlocked(repo, manual) {
  const name = repo.full_name.toLowerCase();
  if (manual.repos.has(name) || manual.owners.has(name.split('/')[0])) return true;
  if (repo.fork || repo.archived) return true;
  const text = [repo.name, repo.description || '', (repo.topics || []).join(' ')].join(' ');
  return isRepetitive(repo.description) || BLOCK_PATTERNS.some(re => re.test(text) || re.test(repo.name));
}

function categorize(repo) {
  const text = [repo.description || '', (repo.topics || []).join(' '), repo.name].join(' ');
  return CATEGORY_RULES.filter(([, re]) => re.test(text)).map(([c]) => c);
}

async function gh(url) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'trendpulse-collector' };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 403 || res.status === 429) {
      const reset = Number(res.headers.get('x-ratelimit-reset') || 0) * 1000;
      const wait = Math.min(Math.max(reset - Date.now(), 5000), 65000);
      console.warn(`rate limited, waiting ${Math.round(wait / 1000)}s`);
      await new Promise(r => setTimeout(r, wait));
      continue;
    }
    if (!res.ok) throw new Error(`GitHub API ${res.status} for ${url}`);
    return res.json();
  }
  throw new Error(`GitHub API kept rate limiting: ${url}`);
}

function isoDay(msAgo) {
  return new Date(Date.now() - msAgo).toISOString().split('T')[0];
}

async function fetchCandidates() {
  const since = isoDay(WINDOW_DAYS * 24 * HOUR);
  const base = 'https://api.github.com/search/repositories';
  const queries = [
    `created:>${since} stars:>20`,                       // global top
    `created:>${since} stars:20..500`,                    // shadow radar: small repos
    ...LANGS.map(l => `created:>${since} stars:>10 language:${l}`)
  ];
  const seen = new Map();
  for (const q of queries) {
    for (const page of [1, 2]) {
      const url = `${base}?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=100&page=${page}`;
      const data = await gh(url);
      for (const r of data.items || []) seen.set(r.full_name.toLowerCase(), r);
      if (!data.items || data.items.length < 100) break;
    }
  }
  return [...seen.values()];
}

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

/** Stars gained between (now - hours) and now, using interpolation on history. */
function starsAt(history, t) {
  if (!history.length) return null;
  if (t <= history[0][0]) return history[0][1];
  for (let i = 1; i < history.length; i++) {
    const [t1, s1] = history[i];
    if (t1 >= t) {
      const [t0, s0] = history[i - 1];
      return s0 + (s1 - s0) * ((t - t0) / (t1 - t0 || 1));
    }
  }
  return history[history.length - 1][1];
}

function metrics(repo, history, now) {
  const stars = repo.stargazers_count;
  const ageH = Math.max((now - new Date(repo.created_at).getTime()) / HOUR, 1);
  const lifetimeVel = stars / ageH;

  const first = history[0];
  const trackedH = first ? (now - first[0]) / HOUR : 0;

  // Recent velocity: last 6h if we have it, else whatever history we have, else lifetime.
  let recentVel = lifetimeVel, prevVel = null, basis = 'lifetime', span = 6;
  if (trackedH >= 1) {
    span = Math.min(6, trackedH);
    recentVel = (stars - starsAt(history, now - span * HOUR)) / span;
    basis = `${Math.round(span)}h`;
    if (trackedH >= 2 * span) {
      const a = starsAt(history, now - 2 * span * HOUR);
      const b = starsAt(history, now - span * HOUR);
      prevVel = (b - a) / span;
    }
  }
  const accel = prevVel === null ? null : (recentVel - prevVel) / span; // stars/hr per hour
  const delta24h = trackedH >= 20 ? Math.round(stars - starsAt(history, now - 24 * HOUR)) : null;

  let trajectory = 'NEW';
  if (prevVel !== null) {
    const ratio = prevVel > 0 ? recentVel / prevVel : (recentVel > 0 ? 2 : 1);
    trajectory = ratio > 1.15 ? 'ACCELERATING' : ratio < 0.85 ? 'COOLING' : 'STEADY';
  }

  const accelBoost = prevVel === null ? 1 : Math.min(Math.max(recentVel / Math.max(prevVel, 0.1), 0.5), 2);
  const youth = 1 + Math.max(0, (72 - ageH) / 72) * 0.5; // bonus for repos < 3 days old
  const pulse = recentVel * Math.log10(stars + 10) * accelBoost * youth * 10;
  const shadow = stars < 500 && recentVel >= 5; // 120+ stars/day while still small

  return {
    stars, ageHours: +ageH.toFixed(1),
    velocity: +recentVel.toFixed(2), velocityBasis: basis,
    lifetimeVelocity: +lifetimeVel.toFixed(2),
    acceleration: accel === null ? null : +accel.toFixed(3),
    delta24h, trajectory, shadow,
    pulse: Math.round(pulse)
  };
}

function xmlEscape(s) {
  return String(s ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

function buildRss(repos, generatedAt) {
  const items = repos.slice(0, 25).map(r => `    <item>
      <title>${xmlEscape(`${r.full_name} (+${r.velocity}★/hr, pulse ${r.pulse})`)}</title>
      <link>${xmlEscape(r.html_url)}</link>
      <guid isPermaLink="false">${xmlEscape(`${r.full_name}@${generatedAt.slice(0, 10)}`)}</guid>
      <description>${xmlEscape(`${r.description || 'No description'} | ${r.stars} stars | ${r.trajectory}${r.language ? ' | ' + r.language : ''}`)}</description>
      <pubDate>${new Date(generatedAt).toUTCString()}</pubDate>
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>TrendPulse: GitHub breakout radar</title>
    <link>${xmlEscape(SITE_URL)}</link>
    <description>Fast-accelerating new GitHub repositories, refreshed every few hours.</description>
    <lastBuildDate>${new Date(generatedAt).toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;
}

async function writeBadges(repos) {
  await mkdir(BADGES, { recursive: true });
  const keep = new Set();
  for (const [i, r] of repos.slice(0, 100).entries()) {
    const file = `${r.full_name.replace('/', '__').toLowerCase()}.json`;
    keep.add(file);
    const badge = {
      schemaVersion: 1,
      label: 'TrendPulse',
      message: `#${i + 1} breakout · +${r.velocity}★/hr`,
      color: i < 10 ? 'ff3131' : i < 50 ? '39ff14' : '00f3ff',
      labelColor: '000000'
    };
    await writeFile(path.join(BADGES, file), JSON.stringify(badge) + '\n');
  }
  for (const f of await readdir(BADGES)) if (!keep.has(f)) await unlink(path.join(BADGES, f));
}

async function main() {
  await mkdir(DATA, { recursive: true });
  const now = Date.now();
  const historyFile = path.join(DATA, 'history.json');
  const history = await readJson(historyFile, {});

  const manual = await loadBlocklist();
  const fetched = await fetchCandidates();
  const candidates = fetched.filter(r => !isBlocked(r, manual));
  console.log(`fetched ${fetched.length} candidate repos, ${fetched.length - candidates.length} blocked`);

  // Append snapshot, prune old points and stale repos.
  const cutoff = now - HISTORY_DAYS * 24 * HOUR;
  for (const r of candidates) {
    const key = r.full_name;
    const h = (history[key] || []).filter(([t]) => t >= cutoff);
    const last = h[h.length - 1];
    if (!last || now - last[0] > 20 * 60 * 1000) h.push([now, r.stargazers_count]);
    history[key] = h.slice(-MAX_POINTS);
  }
  for (const key of Object.keys(history)) {
    const h = history[key];
    if (!h.length || h[h.length - 1][0] < now - 2 * 24 * HOUR) delete history[key];
  }

  const repos = candidates.map(r => {
    const h = history[r.full_name] || [];
    return {
      full_name: r.full_name,
      html_url: r.html_url,
      description: r.description || '',
      language: r.language || null,
      topics: r.topics || [],
      categories: categorize(r),
      created_at: r.created_at,
      owner_avatar: r.owner?.avatar_url || null,
      ...metrics(r, h, now),
      history: h.slice(-48)
    };
  }).sort((a, b) => b.pulse - a.pulse);

  const generatedAt = new Date(now).toISOString();
  const latest = {
    generatedAt,
    windowDays: WINDOW_DAYS,
    count: Math.min(repos.length, MAX_OUTPUT),
    tracked: repos.length,
    note: 'velocity = stars/hr over the last tracked window (lifetime average for repos seen once). acceleration = change in velocity per hour. pulse = velocity x log10(stars) x acceleration boost x youth boost.',
    repos: repos.slice(0, MAX_OUTPUT)
  };

  await writeFile(historyFile, JSON.stringify(history) + '\n');
  await writeFile(path.join(DATA, 'latest.json'), JSON.stringify(latest) + '\n');
  await writeFile(path.join(ROOT, 'feed.xml'), buildRss(repos, generatedAt));
  await writeBadges(repos);
  console.log(`wrote ${repos.length} repos; top: ${repos.slice(0, 3).map(r => r.full_name).join(', ')}`);
}

main().catch(err => { console.error(err); process.exit(1); });
