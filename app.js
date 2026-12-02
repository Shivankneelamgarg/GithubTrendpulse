/**
 * TrendPulse v2 dashboard.
 * Reads static snapshots written by scripts/collect.mjs (GitHub Actions).
 * Falls back to a token-free live scan of the GitHub search API if snapshots are missing.
 * No token is ever requested or stored.
 */

const DATA_URL = 'data/latest.json';
const REFRESH_MS = 5 * 60 * 1000;
const BADGE_BASE = 'https://img.shields.io/endpoint?url=';
const SITE = location.origin + location.pathname.replace(/index\.html$/, '');

const STATE = {
    repos: [],
    generatedAt: null,
    tracked: 0,
    mode: 'LOADING',
    filters: { q: '', lang: '', topic: '', sort: 'pulse', shadow: false }
};

const $ = id => document.getElementById(id);
const els = {
    radarBody: $('radar-body'), signalsList: $('signals-list'), shadowList: $('shadow-list'),
    currentTime: $('current-time'), lastScan: $('last-scan'), syncStatus: $('sync-status'),
    engineStatus: $('engine-status'), tracked: $('tracked-count'), showing: $('showing-count'),
    search: $('search'), langFilter: $('lang-filter'), topicFilter: $('topic-filter'),
    sortBy: $('sort-by'), shadowOnly: $('shadow-only'), toast: $('toast')
};

/* ---------- safety helpers ---------- */
function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeGithubUrl(url) {
    return typeof url === 'string' && url.startsWith('https://github.com/') ? url : '#';
}
function fmt(n, digits = 0) {
    if (n === null || n === undefined || Number.isNaN(n)) return '--';
    return Number(n).toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
function timeAgo(iso) {
    if (!iso) return '--';
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'JUST_NOW';
    if (mins < 60) return `${mins}M_AGO`;
    const h = Math.floor(mins / 60);
    return h < 48 ? `${h}H_AGO` : `${Math.floor(h / 24)}D_AGO`;
}

/* ---------- data loading ---------- */
async function loadSnapshot() {
    const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`SNAPSHOT_${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.repos) || !data.repos.length) throw new Error('SNAPSHOT_EMPTY');
    STATE.repos = data.repos;
    STATE.generatedAt = data.generatedAt;
    STATE.tracked = data.tracked || data.repos.length;
    STATE.mode = 'SNAPSHOT';
}

/* Same spam filter as scripts/collect.mjs (kept short for the fallback path). */
const SPAM = [/\b(nsfw|porn|hentai|crack(ed)?|keygen|activator|cheat|aimbot|executor|mod ?menu|free download|windows x64|x64 portable|portable studio|keyless)\b/i, /-(x64|x86|setup|portable)$/i];
function isSpam(r) {
    const parts = (r.description || '').split(',').map(p => p.trim().toLowerCase()).filter(Boolean);
    const head = parts[0] ? parts[0].split(/\s+/).slice(0, 2).join(' ') : '';
    if (parts.length >= 4 && parts.filter(p => p.startsWith(head)).length >= 3) return true;
    const text = `${r.name} ${r.description || ''} ${(r.topics || []).join(' ')}`;
    return r.fork || SPAM.some(re => re.test(text) || re.test(r.name));
}

/** Token-free fallback: one search call, lifetime velocity only. */
async function loadLive() {
    const since = new Date(Date.now() - 7 * 864e5).toISOString().split('T')[0];
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(`created:>${since}`)}&sort=stars&order=desc&per_page=100`;
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 403 || res.status === 429) throw new Error('GITHUB_RATE_LIMIT: TRY AGAIN IN A MINUTE');
    if (!res.ok) throw new Error(`GH_API_ERROR_${res.status}`);
    const data = await res.json();
    STATE.repos = (data.items || []).filter(r => !isSpam(r)).map(r => {
        const ageHours = Math.max((Date.now() - new Date(r.created_at).getTime()) / 36e5, 1);
        const velocity = r.stargazers_count / ageHours;
        return {
            full_name: r.full_name, html_url: r.html_url, description: r.description || '',
            language: r.language, topics: r.topics || [], categories: [], created_at: r.created_at,
            stars: r.stargazers_count, ageHours, velocity: +velocity.toFixed(2), acceleration: null,
            delta24h: null, trajectory: 'NEW', shadow: r.stargazers_count < 500 && velocity >= 5,
            pulse: Math.round(velocity * Math.log10(r.stargazers_count + 10) * 10), history: []
        };
    }).sort((a, b) => b.pulse - a.pulse);
    STATE.generatedAt = new Date().toISOString();
    STATE.tracked = STATE.repos.length;
    STATE.mode = 'LIVE_FALLBACK';
}

async function refresh() {
    setEngine('SCANNING');
    try {
        try {
            await loadSnapshot();
        } catch (snapErr) {
            console.warn('snapshot unavailable, using live fallback:', snapErr.message);
            await loadLive();
        }
        populateLanguages();
        render();
        setEngine('IDLE');
    } catch (err) {
        console.error(err);
        setEngine(`ERROR: ${err.message}`);
        if (!STATE.repos.length) {
            els.radarBody.innerHTML = `<tr><td colspan="9" class="loading-state error">${esc(err.message)}</td></tr>`;
        }
    }
}

/* ---------- filtering ---------- */
function filtered() {
    const { q, lang, topic, sort, shadow } = STATE.filters;
    const needle = q.toLowerCase();
    const list = STATE.repos.filter(r =>
        (!lang || (r.language || '').toLowerCase() === lang) &&
        (!topic || (r.categories || []).includes(topic) || (r.topics || []).some(t => t.includes(topic))) &&
        (!shadow || r.shadow) &&
        (!needle || r.full_name.toLowerCase().includes(needle) || (r.description || '').toLowerCase().includes(needle))
    );
    const key = {
        pulse: r => r.pulse, velocity: r => r.velocity, stars: r => r.stars,
        acceleration: r => r.acceleration ?? -Infinity, newest: r => new Date(r.created_at).getTime()
    }[sort] || (r => r.pulse);
    return [...list].sort((a, b) => key(b) - key(a));
}

function populateLanguages() {
    const counts = {};
    for (const r of STATE.repos) if (r.language) counts[r.language] = (counts[r.language] || 0) + 1;
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 15);
    const current = els.langFilter.value;
    els.langFilter.innerHTML = '<option value="">LANG: ALL</option>' +
        top.map(([l, n]) => `<option value="${esc(l.toLowerCase())}">${esc(l.toUpperCase())} (${n})</option>`).join('');
    els.langFilter.value = current;
}

/* ---------- rendering ---------- */
function sparkline(history) {
    if (!history || history.length < 2) return '<span class="spark-empty">·</span>';
    const w = 90, h = 22;
    const t0 = history[0][0], t1 = history[history.length - 1][0];
    const s = history.map(p => p[1]);
    const min = Math.min(...s), max = Math.max(...s);
    const pts = history.map(([t, v]) => {
        const x = ((t - t0) / ((t1 - t0) || 1)) * w;
        const y = h - ((v - min) / ((max - min) || 1)) * (h - 2) - 1;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

const TRAJ = {
    ACCELERATING: ['up', '▲ ACCELERATING'],
    STEADY: ['steady', '► STEADY'],
    COOLING: ['down', '▼ COOLING'],
    NEW: ['new', '◆ NEW_SIGNAL']
};

function render() {
    const list = filtered();
    els.tracked.textContent = STATE.tracked;
    els.showing.textContent = list.length;
    els.syncStatus.textContent = STATE.mode;
    els.lastScan.textContent = timeAgo(STATE.generatedAt);

    if (!list.length) {
        els.radarBody.innerHTML = '<tr><td colspan="9" class="loading-state">NO_MATCHES // ADJUST_FILTERS</td></tr>';
    } else {
        els.radarBody.innerHTML = list.slice(0, 150).map((r, i) => {
            const rank = i === 0 ? '👑 1' : i === 1 ? '🔥 2' : i === 2 ? '🚀 3' : String(i + 1);
            const [cls, label] = TRAJ[r.trajectory] || TRAJ.NEW;
            const accel = r.acceleration === null || r.acceleration === undefined ? '--' :
                `${r.acceleration > 0 ? '+' : ''}${fmt(r.acceleration, 2)}`;
            const tags = [r.language, ...(r.categories || [])].filter(Boolean).slice(0, 4)
                .map(t => `<span class="tag">${esc(t)}</span>`).join('');
            return `
            <tr class="fade-in">
                <td class="v-rank">${rank}</td>
                <td class="v-repo">
                    <a href="${esc(safeGithubUrl(r.html_url))}" target="_blank" rel="noopener noreferrer">${esc(r.full_name)}</a>
                    ${r.shadow ? '<span class="tag shadow">SHADOW</span>' : ''}
                    <div class="repo-desc">${esc(r.description || 'NO_DESCRIPTION_PROVIDED')}</div>
                    <div class="tags">${tags}<span class="age">AGE ${fmt(r.ageHours / 24, 1)}D</span></div>
                </td>
                <td>${fmt(r.stars)}</td>
                <td class="v-velocity">+${fmt(r.velocity, 2)}</td>
                <td class="${r.acceleration > 0 ? 'up' : r.acceleration < 0 ? 'down' : ''}">${accel}</td>
                <td>${r.delta24h === null || r.delta24h === undefined ? '--' : '+' + fmt(r.delta24h)}</td>
                <td class="v-pulse">${fmt(r.pulse)}</td>
                <td class="traj ${cls}">${sparkline(r.history)}<div>${label}</div></td>
                <td><button class="terminal-btn mini" data-badge="${esc(r.full_name)}" title="Copy README badge">BADGE</button></td>
            </tr>`;
        }).join('');
    }
    renderSidebars();
}

function renderSidebars() {
    const accelerating = STATE.repos.filter(r => r.trajectory === 'ACCELERATING')
        .sort((a, b) => b.acceleration - a.acceleration);
    const rest = STATE.repos.filter(r => r.trajectory !== 'ACCELERATING')
        .sort((a, b) => b.velocity - a.velocity);
    const signals = [...accelerating, ...rest].slice(0, 5);
    els.signalsList.innerHTML = signals.map(r => `
        <a class="signal-item" href="${esc(safeGithubUrl(r.html_url))}" target="_blank" rel="noopener noreferrer">
            <div class="sig-header">[!] ${r.trajectory === 'ACCELERATING' ? 'ACCELERATION_SPIKE' : 'BREAKOUT_DETECTED'}</div>
            <div class="sig-body">${esc(r.full_name.split('/')[1].toUpperCase())} >> +${fmt(r.velocity, 1)}★/HR</div>
        </a>`).join('') || '<div class="signal-item placeholder">NO_SIGNALS</div>';

    const shadows = STATE.repos.filter(r => r.shadow).sort((a, b) => b.velocity - a.velocity).slice(0, 6);
    els.shadowList.innerHTML = shadows.map(r => `
        <a class="signal-item" href="${esc(safeGithubUrl(r.html_url))}" target="_blank" rel="noopener noreferrer">
            <div class="sig-header">${esc(r.full_name)}</div>
            <div class="sig-body">${fmt(r.stars)}★ // +${fmt(r.velocity, 1)}★/HR</div>
        </a>`).join('') || '<div class="signal-item placeholder">NO_SHADOW_SIGNALS</div>';
}

/* ---------- UI ---------- */
function setEngine(s) { els.engineStatus.textContent = s; }

function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => els.toast.classList.add('hidden'), 2500);
}

async function copyBadge(fullName) {
    const file = `${fullName.replace('/', '__').toLowerCase()}.json`;
    const endpoint = `${SITE}data/badges/${file}`;
    const md = `[![TrendPulse](${BADGE_BASE}${encodeURIComponent(endpoint)})](${SITE})`;
    try {
        await navigator.clipboard.writeText(md);
        toast('BADGE_MARKDOWN_COPIED');
    } catch {
        prompt('Copy this badge markdown:', md);
    }
}

function setupEventListeners() {
    let t;
    els.search.addEventListener('input', e => {
        clearTimeout(t);
        t = setTimeout(() => { STATE.filters.q = e.target.value.trim(); render(); }, 150);
    });
    els.langFilter.addEventListener('change', e => { STATE.filters.lang = e.target.value; render(); });
    els.topicFilter.addEventListener('change', e => { STATE.filters.topic = e.target.value; render(); });
    els.sortBy.addEventListener('change', e => { STATE.filters.sort = e.target.value; render(); });
    els.shadowOnly.addEventListener('change', e => { STATE.filters.shadow = e.target.checked; render(); });
    els.radarBody.addEventListener('click', e => {
        const btn = e.target.closest('[data-badge]');
        if (btn) copyBadge(btn.dataset.badge);
    });
}

function startClock() {
    const tick = () => {
        els.currentTime.textContent = new Date().toUTCString().split(' ')[4] + ' UTC';
        if (STATE.generatedAt) els.lastScan.textContent = timeAgo(STATE.generatedAt);
    };
    tick();
    setInterval(tick, 1000);
}

function init() {
    setupEventListeners();
    startClock();
    refresh();
    setInterval(refresh, REFRESH_MS);
}

init();
