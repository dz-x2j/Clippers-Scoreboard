// Clippers Scoreboard. Plain JavaScript with no build step.
// Scores and stats come from ESPN's public feeds.

import { initExtras } from './extras.js';

const TEAM_ID = '12';
const SITE = 'https://site.web.api.espn.com/apis/site/v2/sports/basketball/nba';
const STANDINGS_URL = 'https://site.web.api.espn.com/apis/v2/sports/basketball/nba/standings';
const ATHLETE = 'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes';
const TICKETS_OFFICIAL = 'https://www.nba.com/clippers/tickets';
const ARENA = { name: 'Intuit Dome', address: '3930 W Century Blvd, Inglewood, CA 90303' };

const state = {
  schedule: null,      // normalized games, oldest first
  scheduleFilter: 'all',
  pinnedGameId: null,  // a past game picked from the schedule
  lastAnnounce: '',
  playerSort: { key: 'PTS', dir: 'desc' },
  players: null,
  newsFilter: 'All',
  news: null,
  loaded: {},
  open: {},           // which fold-out sections are open
  fullStats: localStorage.getItem('fullStats') === '1',
  liveTimer: null,
};

/* ---------- small helpers ---------- */

const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

async function getJSON(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const fmtDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const fmtStamp = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const fmtLong = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

function relTime(date) {
  const mins = Math.round((Date.now() - date.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

function countdown(date) {
  let mins = Math.max(0, Math.round((date.getTime() - Date.now()) / 60000));
  const d = Math.floor(mins / 1440); mins -= d * 1440;
  const h = Math.floor(mins / 60); mins -= h * 60;
  const parts = [];
  if (d) parts.push(`${d} day${d === 1 ? '' : 's'}`);
  if (h) parts.push(`${h} hr`);
  if (!d) parts.push(`${mins} min`);
  return parts.join(' ');
}

function newWindowLink(href, label, cls) {
  return el('a', { href, target: '_blank', rel: 'noopener noreferrer', class: cls },
    label, el('span', { class: 'sr-only' }, ' (opens in a new window)'));
}

const darkMode = window.matchMedia('(prefers-color-scheme: dark)');

function logoImg(team, size, onDark = darkMode.matches) {
  if (!team.logo) return null;
  // ESPN offers a version of each logo made for dark backgrounds.
  const src = onDark ? team.logo.replace('/teamlogos/nba/500/', '/teamlogos/nba/500-dark/') : team.logo;
  return el('img', { src, alt: `${team.name} logo`, width: size, height: size, loading: 'lazy' });
}

function tableWrap(label, table, extraClass = '') {
  return el('div', { class: `table-wrap ${extraClass}`, role: 'region', 'aria-label': label, tabindex: '0' }, table);
}

const ICONS = {
  "ticket": "<path d=\"M3.5 8a1.5 1.5 0 0 1 1.5-1.5h14A1.5 1.5 0 0 1 20.5 8v2a2 2 0 0 0 0 4v2a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 16v-2a2 2 0 0 0 0-4zM14.5 6.5v2M14.5 11v2M14.5 15.5v2\"/>",
  "calendar": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"15.5\" rx=\"2.5\"/><path d=\"M3.5 10h17M8 3v4M16 3v4M12 12.5v5M9.5 15h5\"/>",
  "pin": "<path d=\"M12 21.5s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z\"/><circle cx=\"12\" cy=\"10.5\" r=\"2.3\"/>",
  "external": "<path d=\"M14 4.5h5.5V10M19.5 4.5l-8 8M10 6.5H6A1.5 1.5 0 0 0 4.5 8v10A1.5 1.5 0 0 0 6 19.5h10a1.5 1.5 0 0 0 1.5-1.5v-4\"/>"
};

function icon(name) {
  // These are fixed drawings from the list above, never outside content.
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ class: 'ico', viewBox: '0 0 24 24', width: 24, height: 24, fill: 'none',
    stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(k, v);
  svg.innerHTML = ICONS[name];
  return svg;
}

function fold(id, title, content, openByDefault) {
  // A fold-out section. It remembers whether the reader opened it.
  return el('details', { class: 'fold', id, open: state.open[id] ?? openByDefault,
    ontoggle: (e) => { state.open[id] = e.currentTarget.open; } },
    el('summary', {}, el('h3', {}, title)), content);
}

function statsToggle(id, rerender) {
  return el('button', { class: 'btn small-btn', type: 'button', id,
    onclick: () => {
      state.fullStats = !state.fullStats;
      localStorage.setItem('fullStats', state.fullStats ? '1' : '0');
      Promise.resolve(rerender()).then(() => document.getElementById(id)?.focus());
    } }, state.fullStats ? 'Show key stats only' : 'Show all stats');
}

function resultBadge(won) {
  return el('span', { class: `badge ${won ? 'badge-w' : 'badge-l'}` },
    el('span', { 'aria-hidden': 'true' }, won ? 'W' : 'L'), el('span', { class: 'sr-only' }, won ? 'Win' : 'Loss'));
}

function stamp() {
  return el('p', { class: 'muted small' }, `Last updated ${fmtStamp.format(new Date())}`);
}

function errorBox(what, retry) {
  return el('div', { class: 'error' },
    el('p', {}, `We could not load ${what} right now. Please try again in a moment.`),
    el('button', { class: 'btn', type: 'button', onclick: retry }, 'Try again'));
}

function announce(text) {
  if (text && text !== state.lastAnnounce) {
    state.lastAnnounce = text;
    $('#announcer').textContent = text;
  }
}

/* ---------- data normalizing ---------- */

function normTeam(c) {
  const t = c?.team || {};
  const score = c?.score;
  return {
    id: String(t.id ?? c?.id ?? ''),
    name: t.displayName || t.name || '',
    short: t.shortDisplayName || t.name || t.abbreviation || '',
    abbr: t.abbreviation || '',
    logo: t.logo || t.logos?.[0]?.href || '',
    score: score && typeof score === 'object' ? score.displayValue : score,
    record: c?.record?.[0]?.displayValue || c?.records?.[0]?.summary || '',
    winner: c?.winner,
    homeAway: c?.homeAway,
    linescores: (c?.linescores || []).map((l) => l.displayValue ?? l.value),
  };
}

function normBroadcasts(comp, usHome) {
  const mine = usHome ? 'home' : 'away';
  const out = [];
  const add = (name, market, kind) => {
    if (!name) return;
    const m = String(market || '').toLowerCase();
    if (m && m !== 'national' && m !== mine) return; // skip the other team's local feed
    if (!out.some((b) => b.name === name)) out.push({ name, national: m === 'national', kind: kind || '' });
  };
  for (const b of comp.geoBroadcasts || []) add(b.media?.shortName, b.market?.type, b.type?.shortName);
  for (const b of comp.broadcasts || []) {
    const market = typeof b.market === 'string' ? b.market : b.market?.type;
    if (b.media?.shortName) add(b.media.shortName, market, b.type?.shortName);
    for (const n of b.names || []) add(n, market, '');
  }
  return out.sort((a, b) => Number(b.national) - Number(a.national));
}

function normGame(ev) {
  const c = ev.competitions?.[0] || {};
  const comps = c.competitors || [];
  const usC = comps.find((x) => String(x.team?.id ?? x.id) === TEAM_ID);
  const themC = comps.find((x) => x !== usC);
  const st = c.status?.type || ev.status?.type || {};
  const status = c.status || ev.status || {};
  const home = usC?.homeAway === 'home';
  const ticket = c.tickets?.[0];
  return {
    id: String(ev.id),
    date: new Date(ev.date),
    timeValid: ev.timeValid !== false,
    home,
    us: normTeam(usC),
    them: normTeam(themC),
    state: st.state || 'pre',
    statusName: st.name || '',
    detail: st.shortDetail || st.detail || st.description || '',
    clock: status.displayClock,
    period: status.period,
    venue: c.venue?.fullName || '',
    city: [c.venue?.address?.city, c.venue?.address?.state].filter(Boolean).join(', '),
    broadcasts: normBroadcasts(c, home),
    ticketUrl: ticket?.links?.[0]?.href || '',
    ticketSummary: ticket?.summary || '',
  };
}

function matchupText(g) {
  return g.home ? `${g.them.name} at ${g.us.name}` : `${g.us.name} at ${g.them.name}`;
}

async function loadSchedule(force) {
  if (state.schedule && !force) return state.schedule;
  const [reg, post] = await Promise.allSettled([
    getJSON(`${SITE}/teams/${TEAM_ID}/schedule`),
    getJSON(`${SITE}/teams/${TEAM_ID}/schedule?seasontype=3`),
  ]);
  if (reg.status !== 'fulfilled') throw reg.reason;
  const events = [...(reg.value.events || []), ...(post.status === 'fulfilled' ? post.value.events || [] : [])];
  const seen = new Set();
  state.schedule = events
    .filter((e) => !seen.has(e.id) && seen.add(e.id))
    .map(normGame)
    .sort((a, b) => a.date - b.date);
  return state.schedule;
}

const upcoming = (games) => games.filter((g) => g.state === 'pre' && g.date.getTime() > Date.now() - 4 * 3600e3);

/* ---------- calendar ---------- */

function calStamp(d) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function calDetails(g) {
  const tv = g.broadcasts.map((b) => b.name).join(', ');
  return tv ? `Watch on ${tv}.` : 'Broadcast details are not posted yet.';
}

function googleCalUrl(g) {
  const end = new Date(g.date.getTime() + 2.5 * 3600e3);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: matchupText(g),
    dates: `${calStamp(g.date)}/${calStamp(end)}`,
    details: calDetails(g),
    location: [g.venue, g.city].filter(Boolean).join(', '),
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}

function downloadIcs(g) {
  const end = new Date(g.date.getTime() + 2.5 * 3600e3);
  const esc = (s) => String(s).replace(/([,;\\])/g, '\\$1');
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Clippers Scoreboard//EN', 'BEGIN:VEVENT',
    `UID:clippers-${g.id}@clippers-scoreboard`,
    `DTSTAMP:${calStamp(new Date())}`,
    `DTSTART:${calStamp(g.date)}`,
    `DTEND:${calStamp(end)}`,
    `SUMMARY:${esc(matchupText(g))}`,
    `DESCRIPTION:${esc(calDetails(g))}`,
    `LOCATION:${esc([g.venue, g.city].filter(Boolean).join(', '))}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  const a = el('a', { href: url, download: `clippers-${g.id}.ics` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// One "Add to calendar" button. Tapping it shows the two calendar choices.
function calendarMenu(g, title) {
  const when = `${title}, ${fmtDate.format(g.date)}`;
  return el('details', { class: 'cal-menu' },
    el('summary', { class: 'btn small-btn' }, icon('calendar'), el('span', {}, 'Add to calendar', el('span', { class: 'sr-only' }, `, ${when}`))),
    el('div', { class: 'cal-options', role: 'group', 'aria-label': `Choose a calendar for ${when}` },
      newWindowLink(googleCalUrl(g), el('span', {}, 'Google', el('span', { class: 'sr-only' }, ` Calendar, ${when}`)), 'cal-option'),
      el('button', { class: 'cal-option', type: 'button', onclick: () => downloadIcs(g),
        'aria-label': `Apple or other calendar, ${when}` }, 'Apple or other')));
}

/* ---------- extras: analytics, charts, preview ---------- */

const X = initExtras({
  el, getJSON, SITE, TEAM_ID, state, fold, tableWrap, resultBadge, logoImg, newWindowLink, stamp, errorBox,
  fmtLong, fmtTime, fmtDate, countdown, statsToggle,
  loadStandings: () => loadStandings(),
  selectTab: (name) => selectTab(name),
});

/* ---------- tabs ---------- */

const tabs = [...document.querySelectorAll('[role="tab"]')];
const renderers = {
  game: () => refreshGame(),
  schedule: () => renderSchedule(),
  players: () => renderPlayers(),
  standings: () => renderStandings(),
  insights: () => X.renderInsights(),
  news: () => renderNews(),
  watch: () => renderWatch(),
};

function selectTab(name, { focus = false, updateHash = true } = {}) {
  const tab = tabs.find((t) => t.id === `tab-${name}`) || tabs[0];
  const key = tab.id.replace('tab-', '');
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
  }
  if (focus) tab.focus();
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (updateHash) history.replaceState(null, '', `#${key}`);
  if (!state.loaded[key] || key === 'game') {
    state.loaded[key] = true;
    renderers[key]();
  }
}

function currentTab() {
  return tabs.find((t) => t.getAttribute('aria-selected') === 'true').id.replace('tab-', '');
}

tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => selectTab(tab.id.replace('tab-', '')));
  tab.addEventListener('keydown', (e) => {
    let next = null;
    if (e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    if (next) {
      e.preventDefault();
      selectTab(next.id.replace('tab-', ''), { focus: true });
    }
  });
});

/* ---------- Game tab ---------- */

function scheduleLive(ms) {
  clearTimeout(state.liveTimer);
  state.liveTimer = setTimeout(() => {
    if (document.hidden || currentTab() !== 'game') return;
    refreshGame();
  }, ms);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && currentTab() === 'game') refreshGame();
});

async function refreshGame() {
  const body = $('#game-body');
  try {
    const games = await loadSchedule();
    // The scoreboard feed has the freshest status for today's game.
    let today = null;
    try {
      const sb = await getJSON(`${SITE}/scoreboard`);
      const ev = (sb.events || []).find((e) =>
        (e.competitions?.[0]?.competitors || []).some((c) => String(c.team?.id) === TEAM_ID));
      if (ev) {
        today = normGame(ev);
        const idx = games.findIndex((g) => g.id === today.id);
        if (idx >= 0) {
          // Keep the schedule's ticket and channel details. Update status and scores.
          const keep = games[idx];
          games[idx] = { ...keep, ...today, broadcasts: keep.broadcasts.length ? keep.broadcasts : today.broadcasts,
            ticketUrl: keep.ticketUrl, ticketSummary: keep.ticketSummary };
          today = games[idx];
        }
      }
    } catch { /* fall back to the schedule alone */ }

    const finals = games.filter((g) => g.state === 'post');
    const pinned = state.pinnedGameId && games.find((g) => g.id === state.pinnedGameId);
    let featured = pinned || null;
    if (!featured && today && today.state !== 'pre') featured = today;
    if (!featured) featured = games.find((g) => g.state === 'in') || finals[finals.length - 1] || null;
    const next = upcoming(games)[0] || null;

    let summary = null;
    if (featured) {
      try { summary = await getJSON(`${SITE}/summary?event=${featured.id}`); } catch { /* show the score only */ }
    }
    let preview = null;
    if (next && !pinned && !(featured && featured.state === 'in')) {
      try { preview = await X.loadPreview(next); } catch { /* show the short version */ }
    }
    renderGame(featured, summary, next, Boolean(pinned), preview, games);

    const live = featured && featured.state === 'in' && !pinned;
    const soon = next && next.date.getTime() - Date.now() < 30 * 60e3;
    scheduleLive(live ? 15000 : soon ? 30000 : 5 * 60e3);
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('the game', () => refreshGame()));
    scheduleLive(60000);
  }
}

function renderGame(game, summary, next, pinned, preview, games) {
  const body = $('#game-body');
  // Remember scroll positions and focus so a live refresh does not interrupt reading.
  const scrolls = [...body.querySelectorAll('.table-wrap')].map((n) => n.scrollLeft);
  const focusId = document.activeElement?.id;
  const out = [];

  if (pinned) {
    out.push(el('div', { class: 'toolbar' },
      el('button', { class: 'btn', type: 'button', id: 'back-current',
        onclick: () => { state.pinnedGameId = null; refreshGame(); } }, 'Back to the current game')));
  }
  if (!game) {
    out.push(el('p', { class: 'empty' }, 'No games have been played yet this season.'));
  } else {
    out.push(scoreCard(game, summary), X.recapSection(game, summary));
  }
  if (game && summary) {
    out.push(el('h3', {}, pinned || game.state !== 'in' ? 'Game details' : 'Live details'),
      boxScoreSection(summary), teamStatsSection(game, summary),
      X.shotChartSection(game, summary, () => refreshGame()), X.winProbSection(game, summary),
      playsSection(game, summary));
  } else if (game) {
    out.push(el('p', { class: 'empty' }, 'Detailed stats are not available for this game yet.'));
  }
  // The next game comes last, after everything about the game just played.
  if (next && !pinned && (!game || game.state !== 'in')) out.push(X.matchupPreview(next, preview, games || []));
  out.push(el('div', { class: 'toolbar' }, stamp(),
    el('button', { class: 'btn', type: 'button', id: 'refresh-game', onclick: () => refreshGame() }, 'Refresh')));

  body.replaceChildren(...out.filter(Boolean));
  body.querySelectorAll('.table-wrap').forEach((n, i) => { if (scrolls[i]) n.scrollLeft = scrolls[i]; });
  if (focusId && body.querySelector(`#${CSS.escape(focusId)}`)) body.querySelector(`#${CSS.escape(focusId)}`).focus();

  if (game && !pinned) {
    const key = `${game.state}-${game.period || ''}-${game.statusName}`;
    if (state.announceKey && state.announceKey !== key) {
      announce(`${game.detail}. ${game.us.short} ${game.us.score}, ${game.them.short} ${game.them.score}.`);
    }
    state.announceKey = key;
  }
}

function scoreCard(game, summary) {
  // Prefer the freshest numbers from the game summary when we have them.
  const hc = summary?.header?.competitions?.[0];
  let away = game.home ? game.them : game.us;
  let home = game.home ? game.us : game.them;
  let detail = game.detail;
  let st = game.state;
  if (hc) {
    const a = hc.competitors?.find((c) => c.homeAway === 'away');
    const h = hc.competitors?.find((c) => c.homeAway === 'home');
    if (a && h) {
      away = { ...away, ...pick(normTeam(a)) };
      home = { ...home, ...pick(normTeam(h)) };
    }
    const t = hc.status?.type;
    if (t) { detail = t.shortDetail || t.detail || detail; st = t.state || st; }
  }
  const us = away.id === TEAM_ID ? away : home;
  const them = us === away ? home : away;
  const diff = Number(us.score) - Number(them.score);

  let banner = null;
  if (st === 'post' && diff) {
    banner = el('p', { class: 'result-banner' }, resultBadge(diff > 0),
      diff > 0 ? ` Clippers win by ${diff}` : ` Clippers lose by ${-diff}`);
  } else if (st === 'in') {
    banner = el('p', { class: 'result-banner' },
      diff > 0 ? `Clippers lead by ${diff}` : diff < 0 ? `Clippers trail by ${-diff}` : 'Tied game');
  }

  const side = (t) => el('div', { class: `sb-team ${t.id === TEAM_ID ? 'is-clippers' : ''}` },
    logoImg(t, 64, true),
    el('span', { class: 'name' }, t.short || t.name),
    st !== 'pre' ? el('span', { class: 'sb-score' }, t.score ?? '0') : null,
    t.record ? el('span', { class: 'muted small' }, t.record) : null);

  const card = el('section', { class: 'card scorecard', 'aria-labelledby': 'score-heading' },
    el('h3', { id: 'score-heading', class: 'sr-only' }, `${away.name} at ${home.name}`),
    el('p', { class: 'sc-meta' }, `${fmtDate.format(game.date)} · ${game.venue || game.city}`),
    el('div', { class: 'scoreboard' },
      side(away),
      el('div', { class: 'sb-mid' },
        st === 'in' ? el('span', { class: 'status-pill live' }, 'Live') : null,
        el('div', { class: 'clock' }, st === 'pre' ? fmtTime.format(game.date) : detail)),
      side(home)),
    banner);

  if (away.linescores?.length) {
    const n = Math.max(away.linescores.length, home.linescores.length);
    const head = el('tr', {}, el('th', { scope: 'col' }, el('span', { class: 'sr-only' }, 'Team')));
    for (let i = 0; i < n; i++) head.append(el('th', { scope: 'col' }, i < 4 ? `Q${i + 1}` : `OT${i - 3 > 1 ? i - 3 : ''}`));
    head.append(el('th', { scope: 'col' }, 'T'));
    const row = (t) => {
      const tr = el('tr', {}, el('th', { scope: 'row' }, t.abbr || t.short));
      for (let i = 0; i < n; i++) tr.append(el('td', {}, t.linescores[i] ?? '-'));
      tr.append(el('td', {}, el('strong', {}, t.score ?? '')));
      return tr;
    };
    card.append(tableWrap('Score by quarter',
      el('table', { class: 'tight' }, el('caption', { class: 'sr-only' }, 'Score by quarter'), el('thead', {}, head), el('tbody', {}, row(away), row(home)))));
  }
  if (st !== 'post' && game.broadcasts.length) {
    card.append(el('p', {}, el('strong', {}, 'Watch on '), game.broadcasts.map((b) => b.name).join(', ')));
  }
  return card;
}

function pick(t) {
  // Keep only fields that have a value, so we do not erase good data.
  return Object.fromEntries(Object.entries(t).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length)));
}

const TEAM_STATS = [
  ['fieldGoalsMade-fieldGoalsAttempted', 'Field goals'], ['fieldGoalPct', 'Field goal %'],
  ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', '3-pointers'], ['threePointFieldGoalPct', '3-point %'],
  ['freeThrowsMade-freeThrowsAttempted', 'Free throws'], ['totalRebounds', 'Rebounds'], ['assists', 'Assists'],
  ['steals', 'Steals'], ['blocks', 'Blocks'], ['turnovers', 'Turnovers'],
  ['pointsInPaint', 'Points in paint'], ['fastBreakPoints', 'Fast break pts'], ['largestLead', 'Largest lead'],
];

function teamStatsSection(game, summary) {
  const teams = summary.boxscore?.teams || [];
  if (teams.length < 2 || !teams[0].statistics?.length) return null;
  const usT = teams.find((t) => String(t.team?.id) === TEAM_ID) || teams[0];
  const themT = teams.find((t) => t !== usT);
  const val = (t, name) => t.statistics.find((s) => s.name === name)?.displayValue;
  const rows = TEAM_STATS.filter(([name]) => val(usT, name) != null).map(([name, label]) =>
    el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, val(usT, name)), el('td', {}, val(themT, name) ?? '-')));
  return fold('fold-team', 'Team stats',
    tableWrap('Team stats', el('table', { class: 'tight' },
      el('caption', { class: 'sr-only' }, 'Team stats comparison'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Stat'),
        el('th', { scope: 'col' }, usT.team?.abbreviation || 'LAC'),
        el('th', { scope: 'col' }, themT.team?.abbreviation || 'Opp'))),
      el('tbody', {}, rows))), false);
}

const KEY_BOX = ['PTS', 'REB', 'AST', 'FG'];

function boxScoreSection(summary) {
  const groups = [...(summary.boxscore?.players || [])];
  if (!groups.length) return null;
  groups.sort((a, b) => Number(String(b.team?.id) === TEAM_ID) - Number(String(a.team?.id) === TEAM_ID));
  const content = el('div', {},
    el('div', { class: 'toolbar' },
      el('p', { class: 'muted small' }, state.fullStats ? 'Swipe a table sideways to see every stat.' : 'Showing points, field goals, rebounds and assists.'),
      el('span', { class: 'spacer' }), statsToggle('toggle-box', () => refreshGame())));
  for (const grp of groups) {
    const s = grp.statistics?.[0];
    if (!s) continue;
    const all = s.labels || [];
    const cols = all.map((label, i) => ({ label, i })).filter((c) => state.fullStats || KEY_BOX.includes(c.label));
    const teamName = grp.team?.displayName || 'Team';
    const tbody = el('tbody', {});
    const addGroup = (title, list) => {
      if (!list.length) return;
      tbody.append(el('tr', { class: 'group-row' }, el('th', { scope: 'colgroup', colspan: cols.length + 1 }, title)));
      for (const a of list) {
        const name = el('th', { scope: 'row' }, a.athlete?.shortName || a.athlete?.displayName || 'Player');
        if (a.didNotPlay || !a.stats?.length) {
          tbody.append(el('tr', {}, name, el('td', { class: 'left muted', colspan: cols.length }, 'Did not play')));
        } else {
          tbody.append(el('tr', {}, name, cols.map((c) => el('td', {}, a.stats[c.i] ?? '-'))));
        }
      }
    };
    const athletes = s.athletes || [];
    addGroup('Starters', athletes.filter((a) => a.starter));
    addGroup('Bench', athletes.filter((a) => !a.starter));
    if (s.totals?.length) {
      tbody.append(el('tr', { class: 'total-row' }, el('th', { scope: 'row' }, 'Team'),
        cols.map((c) => el('td', {}, s.totals[c.i] || ''))));
    }
    content.append(
      el('h4', {}, teamName),
      tableWrap(`${teamName} player stats`, el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, `${teamName} player stats`),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Player'), cols.map((c) => el('th', { scope: 'col' }, c.label)))),
        tbody), 'sticky-col'));
  }
  return fold('fold-box', 'Player stats', content, true);
}

function playsSection(game, summary) {
  const plays = summary.plays || [];
  if (!plays.length) return null;
  const hc = summary.header?.competitions?.[0];
  const abbr = (side) => hc?.competitors?.find((c) => c.homeAway === side)?.team?.abbreviation || side;
  const recent = plays.slice(-25).reverse();
  return fold('fold-plays', game.state === 'in' ? 'Play-by-play' : 'Last plays of the game',
    el('div', {},
      el('p', { class: 'muted small' }, 'Newest plays are listed first.'),
      el('ol', { class: 'plays card', reversed: true }, recent.map((p) => el('li', { class: p.scoringPlay ? 'scoring' : '' },
        el('span', {}, p.text || ''),
        el('span', { class: 'muted small' },
          `${p.period?.displayValue?.replace(' Quarter', '') || ''} ${p.clock?.displayValue || ''} · ${abbr('away')} ${p.awayScore}, ${abbr('home')} ${p.homeScore}`))))),
    game.state === 'in');
}

/* ---------- Schedule tab ---------- */

async function renderSchedule(force) {
  const body = $('#schedule-body');
  try {
    const games = await loadSchedule(force);
    const done = games.filter((g) => g.state === 'post');
    const wins = done.filter((g) => g.us.winner).length;
    const filters = [['all', 'All games'], ['upcoming', 'Upcoming'], ['completed', 'Completed']];
    const list = games.filter((g) => state.scheduleFilter === 'all'
      || (state.scheduleFilter === 'completed' ? g.state === 'post' : g.state !== 'post'));

    if (state.scheduleFilter === 'completed') list.reverse(); // newest result first

    const items = list.map((g) => {
      const title = `${g.home ? 'vs' : 'at'} ${g.them.short || g.them.name}`;
      const side = el('div', { class: 'sg-side' });
      if (g.state === 'post') {
        side.append(
          el('p', { class: 'sg-result' }, resultBadge(g.us.winner), ` ${g.us.score}-${g.them.score}`),
          el('button', { class: 'btn small-btn', type: 'button',
            'aria-label': `Box score, ${fmtDate.format(g.date)} ${title}`,
            onclick: () => { state.pinnedGameId = g.id; selectTab('game'); window.scrollTo(0, 0); } }, 'Box score'));
      } else if (g.state === 'in') {
        side.append(
          el('p', { class: 'sg-result' }, el('span', { class: 'status-pill live' }, 'Live'), ` ${g.us.score}-${g.them.score}`),
          el('button', { class: 'btn small-btn', type: 'button',
            onclick: () => { state.pinnedGameId = null; selectTab('game'); window.scrollTo(0, 0); } }, 'Watch the score'));
      } else if (/POSTPONED|CANCELED/.test(g.statusName)) {
        side.append(el('p', { class: 'sg-result' }, g.detail));
      } else {
        side.append(
          el('p', { class: 'sg-result' }, g.timeValid ? fmtTime.format(g.date) : 'Time to be announced'),
          el('p', { class: 'muted small' }, g.broadcasts.map((b) => b.name).join(', ') || 'Channel to be announced'),
          g.timeValid ? calendarMenu(g, title) : null);
      }
      return el('li', { class: 'sched-game' },
        logoImg(g.them, 40),
        el('div', { class: 'sg-main' },
          el('p', { class: 'sg-opp' }, title),
          el('p', { class: 'muted small' }, fmtDate.format(g.date))),
        side);
    });

    body.replaceChildren(
      el('p', { class: 'record-line' }, el('strong', {}, `${wins}-${done.length - wins}`), ' this season. Times are in your local time zone.'),
      el('div', { class: 'toolbar', role: 'group', 'aria-label': 'Filter games' },
        filters.map(([key, label]) => el('button', { class: 'chip', type: 'button', id: `sched-${key}`,
          'aria-pressed': String(state.scheduleFilter === key),
          onclick: () => { state.scheduleFilter = key; renderSchedule().then(() => $(`#sched-${key}`)?.focus()); } }, label))),
      list.length ? el('ul', { class: 'sched-list' }, items) : el('p', { class: 'empty' }, 'No games match this filter.'),
      stamp());
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('the schedule', () => renderSchedule(true)));
  }
}

/* ---------- Players tab ---------- */

const ALL_PLAYER_COLS = ['GP', 'MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TO', 'FG%', '3P%', 'FT%'];
const KEY_PLAYER_COLS = ['GP', 'PTS', 'REB', 'AST'];
const COL_NAMES = { GP: 'Games played', MIN: 'Minutes per game', PTS: 'Points per game', REB: 'Rebounds per game',
  AST: 'Assists per game', STL: 'Steals per game', BLK: 'Blocks per game', TO: 'Turnovers per game',
  'FG%': 'Field goal percentage', '3P%': 'Three-point percentage', 'FT%': 'Free throw percentage' };

async function loadPlayers() {
  if (state.players) return state.players;
  const roster = await getJSON(`${SITE}/teams/${TEAM_ID}/roster`);
  let athletes = roster.athletes || [];
  if (athletes[0]?.items) athletes = athletes.flatMap((g) => g.items);
  const results = await Promise.allSettled(athletes.map((a) => getJSON(`${ATHLETE}/${a.id}/overview`)));
  state.players = athletes.map((a, i) => {
    const stats = {};
    const s = results[i].status === 'fulfilled' ? results[i].value.statistics : null;
    const split = s?.splits?.find((x) => /regular/i.test(x.displayName || ''));
    if (s && split) s.labels.forEach((label, j) => { stats[label] = split.stats[j]; });
    return {
      id: a.id,
      name: a.displayName || a.fullName,
      jersey: a.jersey || '',
      pos: a.position?.abbreviation || '',
      injury: a.injuries?.[0] || null,
      stats,
    };
  });
  return state.players;
}

async function loadInjuryDetails() {
  // Game summaries carry injury details. Use the next or latest game.
  try {
    const games = await loadSchedule();
    const g = upcoming(games)[0] || games.filter((x) => x.state === 'post').pop();
    if (!g) return {};
    const summary = await getJSON(`${SITE}/summary?event=${g.id}`);
    const mine = (summary.injuries || []).find((t) => String(t.team?.id) === TEAM_ID);
    return Object.fromEntries((mine?.injuries || []).map((i) => [String(i.athlete?.id), i]));
  } catch {
    return {};
  }
}

async function renderPlayers() {
  const body = $('#players-body');
  try {
    const [players, details] = await Promise.all([loadPlayers(), state.injuryDetails || loadInjuryDetails()]);
    state.injuryDetails = details;
    const PLAYER_COLS = state.fullStats ? ALL_PLAYER_COLS : KEY_PLAYER_COLS;
    const { key, dir } = state.playerSort;
    const num = (p) => { const v = parseFloat(p.stats[key]); return Number.isNaN(v) ? -Infinity : v; };
    const sorted = [...players].sort((a, b) => key === 'name'
      ? (dir === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name))
      : (dir === 'asc' ? num(a) - num(b) : num(b) - num(a)));

    const sortHead = (k, label, title) => {
      const active = key === k;
      return el('th', { scope: 'col', 'aria-sort': active ? (dir === 'asc' ? 'ascending' : 'descending') : null },
        el('button', { class: 'sort', type: 'button', id: `sort-${k.replace('%', 'pct')}`, title,
          'aria-label': `Sort by ${title}`,
          onclick: () => {
            state.playerSort = { key: k, dir: active ? (dir === 'asc' ? 'desc' : 'asc') : (k === 'name' ? 'asc' : 'desc') };
            renderPlayers().then(() => $(`#sort-${k.replace('%', 'pct')}`)?.focus());
          } }, label, active ? (dir === 'asc' ? ' ▲' : ' ▼') : ''));
    };

    const hurt = players.filter((p) => p.injury);
    const injurySection = el('section', {}, el('h3', {}, 'Injury report'));
    if (!hurt.length) {
      injurySection.append(el('p', {}, 'No injuries are listed right now.'));
    } else {
      injurySection.append(tableWrap('Injury report', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, 'Clippers injury report'),
        el('thead', {}, el('tr', {}, ['Player', 'Status', 'Reason'].map((h) => el('th', { scope: 'col', class: 'left' }, h)))),
        el('tbody', {}, hurt.map((p) => {
          const d = details[String(p.id)];
          return el('tr', {},
            el('th', { scope: 'row' }, p.name),
            el('td', { class: 'left' }, el('span', { class: 'tag' }, p.injury.status || d?.status || 'Listed')),
            el('td', { class: 'left' }, d?.details?.type || 'Not given'));
        })))));
    }

    body.replaceChildren(
      injurySection,
      el('h3', {}, 'Season averages'),
      el('div', { class: 'toolbar' },
        el('p', { class: 'muted small' }, 'Tap a column heading to sort.'),
        el('span', { class: 'spacer' }), statsToggle('toggle-players', () => renderPlayers())),
      tableWrap('Season averages', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, 'Clippers season averages per game'),
        el('thead', {}, el('tr', {}, sortHead('name', 'Player', 'player name'),
          PLAYER_COLS.map((c) => sortHead(c, c, COL_NAMES[c])))),
        el('tbody', {}, sorted.map((p) => el('tr', {},
          el('th', { scope: 'row' }, p.name,
            el('span', { class: 'muted small' }, ` ${[p.jersey && `#${p.jersey}`, p.pos].filter(Boolean).join(' ')}`)),
          PLAYER_COLS.map((c) => el('td', {}, p.stats[c] ?? '-')))))), 'sticky-col'),
      stamp());
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('player stats', () => renderPlayers()));
  }
}

/* ---------- Standings tab ---------- */

let standingsCache = null;
async function loadStandings() {
  if (standingsCache && Date.now() - standingsCache.at < 5 * 60e3) return standingsCache.confs;
  const data = await getJSON(STANDINGS_URL);
  const confs = (data.children || []).map((c) => ({
    name: c.name,
    rows: (c.standings?.entries || []).map((e) => {
      const stat = (n) => e.stats?.find((s) => s.name === n || s.type === n)?.displayValue ?? '-';
      return {
        id: String(e.team?.id), name: e.team?.displayName || '', short: e.team?.shortDisplayName || e.team?.displayName || '', logo: e.team?.logos?.[0]?.href || '',
        seed: parseInt(stat('playoffSeed'), 10) || 99, w: stat('wins'), l: stat('losses'), pct: stat('winPercent'),
        gb: stat('gamesBehind'), home: stat('home'), road: stat('road'), l10: stat('lasttengames'), streak: stat('streak'),
      };
    }).sort((a, b) => a.seed - b.seed),
  }));
  confs.sort((a, b) => Number(b.rows.some((r) => r.id === TEAM_ID)) - Number(a.rows.some((r) => r.id === TEAM_ID)));

  standingsCache = { at: Date.now(), confs };
  return confs;
}

async function renderStandings() {
  const body = $('#standings-body');
  try {
    const confs = await loadStandings();

    const out = [];
    const conf = confs[0];
    const us = conf?.rows.find((r) => r.id === TEAM_ID);
    if (us) {
      const gap = (seed) => {
        const t = conf.rows.find((r) => r.seed === seed);
        if (!t) return null;
        return ((Number(t.w) - Number(us.w)) + (Number(us.l) - Number(t.l))) / 2;
      };
      let picture;
      if (us.seed <= 6) picture = 'That is a guaranteed playoff spot if the season ended today.';
      else if (us.seed <= 10) picture = `That is a play-in spot if the season ended today. They are ${gap(6)} games behind 6th place, the last guaranteed playoff spot.`;
      else picture = `They are ${gap(10)} games behind 10th place, the last play-in spot.`;
      const ord = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4) % 4]}`;
      $('#team-summary').textContent = `LA Clippers · ${us.w}-${us.l} · ${ord(us.seed)} in the West`;
      out.push(el('div', { class: 'card' },
        el('h3', { style: 'margin-top:0' }, 'Playoff picture'),
        el('p', {}, `The Clippers are ${us.w}-${us.l} and sit ${ord(us.seed)} in the ${conf.name}. ${picture}`),
        el('p', { class: 'muted small' }, 'Seeds 1 to 6 make the playoffs. Seeds 7 to 10 go to the play-in tournament.')));
    }
    const cols = [['W', 'Wins', 'w'], ['L', 'Losses', 'l'], ['GB', 'Games behind', 'gb']];
    if (state.fullStats) {
      cols.push(['PCT', 'Win percentage', 'pct'], ['Home', 'Home record', 'home'], ['Road', 'Road record', 'road'],
        ['L10', 'Last ten games', 'l10'], ['Strk', 'Streak', 'streak']);
    }
    out.push(el('div', { class: 'toolbar' }, statsToggle('toggle-standings', () => renderStandings())));
    for (const c of confs) {
      out.push(el('h3', {}, c.name),
        tableWrap(`${c.name} standings`, el('table', { class: 'tight' },
          el('caption', { class: 'sr-only' }, `${c.name} standings`),
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, el('abbr', { title: 'Seed' }, '#')), el('th', { scope: 'col', class: 'left' }, 'Team'),
            cols.map(([h, t]) => el('th', { scope: 'col' }, el('abbr', { title: t }, h))))),
          el('tbody', {}, c.rows.map((r) => el('tr', {
            class: [r.id === TEAM_ID ? 'is-us' : '', r.seed === 7 || r.seed === 11 ? 'cutline' : ''].join(' ').trim() || null },
            el('td', { class: 'left' }, r.seed === 99 ? '-' : r.seed),
            el('th', { scope: 'row', class: 'left' }, el('span', { class: 'team-cell' }, logoImg(r, 24), r.short,
              r.id === TEAM_ID ? el('span', { class: 'sr-only' }, ' (your team)') : null)),
            cols.map(([, , k]) => el('td', {}, r[k]))))))));
    }
    out.push(stamp());
    body.replaceChildren(...out);
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('standings', () => renderStandings()));
  }
}

/* ---------- News tab ---------- */

const SOURCES = ['All', 'ESPN', 'Bleacher Report', 'Sports Illustrated', 'NBA.com', 'Other'];

function sourceGroup(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('espn')) return 'ESPN';
  if (n.includes('bleacher')) return 'Bleacher Report';
  if (n.includes('sports illustrated') || n === 'si' || n.includes('si.com')) return 'Sports Illustrated';
  if (n.includes('nba.com') || n === 'nba') return 'NBA.com';
  return 'Other';
}

async function loadNews(force) {
  if (state.news && !force) return state.news;
  const [gathered, espn] = await Promise.allSettled([
    getJSON(`data/news.json?t=${Math.floor(Date.now() / 300000)}`),
    getJSON(`${SITE}/news?team=${TEAM_ID}&limit=30`),
  ]);
  const items = [];
  if (gathered.status === 'fulfilled') {
    for (const a of gathered.value.articles || []) {
      items.push({ title: a.title, url: a.url, source: a.source, published: new Date(a.published), summary: a.summary || '' });
    }
  }
  if (espn.status === 'fulfilled') {
    for (const a of espn.value.articles || []) {
      const url = (a.links?.web?.href || '').replace(/^http:/, 'https:');
      if (!url || !a.headline) continue;
      items.push({ title: a.headline, url, source: 'ESPN', published: new Date(a.published), summary: a.description || '' });
    }
  }
  if (!items.length) throw new Error('No news sources responded');
  const seen = new Set();
  state.news = items
    .filter((a) => {
      const key = a.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (seen.has(key) || Number.isNaN(a.published.getTime())) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.published - a.published);
  return state.news;
}

async function renderNews(force) {
  const body = $('#news-body');
  try {
    const all = await loadNews(force);
    const list = all.filter((a) => state.newsFilter === 'All' || sourceGroup(a.source) === state.newsFilter).slice(0, 60);
    body.replaceChildren(
      el('p', {}, 'The latest Clippers stories from around the web. Each article opens in a new window.'),
      el('div', { class: 'toolbar', role: 'group', 'aria-label': 'Filter by source' },
        SOURCES.map((s) => el('button', { class: 'chip', type: 'button', id: `news-${s.replace(/\W/g, '')}`,
          'aria-pressed': String(state.newsFilter === s),
          onclick: () => { state.newsFilter = s; renderNews().then(() => $(`#news-${s.replace(/\W/g, '')}`)?.focus()); } }, s)),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn', type: 'button', id: 'news-refresh',
          onclick: () => renderNews(true).then(() => $('#news-refresh')?.focus()) }, 'Refresh')),
      el('p', { class: 'muted small', role: 'status' }, `Showing ${list.length} article${list.length === 1 ? '' : 's'}.`),
      list.length ? el('ul', { class: 'news-list' }, list.map((a) => el('li', { class: 'news-item' },
        el('h3', {}, newWindowLink(a.url, a.title)),
        el('p', { class: 'muted small' }, `${a.source} · ${relTime(a.published)}`),
        a.summary ? el('p', {}, a.summary) : null)))
        : el('p', { class: 'empty' }, 'No recent articles from this source.'),
      stamp());
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('the news', () => renderNews(true)));
  }
}

/* ---------- Watch & Tickets tab ---------- */

async function renderWatch() {
  const body = $('#watch-body');
  try {
    const games = upcoming(await loadSchedule()).slice(0, 12);
    const mapsBase = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${ARENA.name}, ${ARENA.address}`)}`;

    const fmtDow = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
    const fmtMon = new Intl.DateTimeFormat(undefined, { month: 'short' });
    const cards = games.map((g) => {
      const title = `${g.home ? 'vs' : 'at'} ${g.them.name}`;
      const price = g.ticketSummary.match(/\$[\d,]+/)?.[0];
      const sr = el('span', { class: 'sr-only' }, `, ${title}, ${fmtDate.format(g.date)}`);
      const actions = [];
      if (g.home) actions.push(newWindowLink(TICKETS_OFFICIAL, el('span', {}, 'Official tickets', sr.cloneNode(true)), 'btn primary wide'));
      if (g.ticketUrl) {
        actions.push(newWindowLink(g.ticketUrl,
          el('span', {}, price ? `Resale tickets from ${price}` : 'Resale tickets', sr.cloneNode(true)),
          g.home ? 'btn wide' : 'btn primary wide'));
      }
      for (const a of actions) a.prepend(icon('ticket'));
      return el('article', { class: 'card game-card' },
        el('div', { class: 'gc-head' },
          el('div', { class: 'date-badge' },
            el('span', { class: 'db-dow' }, fmtDow.format(g.date)),
            el('span', { class: 'db-day' }, g.date.getDate()),
            el('span', { class: 'db-mon' }, fmtMon.format(g.date))),
          el('div', { class: 'gc-title' },
            el('h4', {}, el('span', { class: 'team-cell' }, logoImg(g.them, 28), title)),
            el('p', {}, g.timeValid ? fmtTime.format(g.date) : 'Time to be announced',
              g.home ? el('span', { class: 'tag home-tag' }, 'Home') : null),
            el('p', { class: 'muted small' }, [g.venue, g.city].filter(Boolean).join(', ') || 'Location to be announced'))),
        el('div', { class: 'gc-watch' },
          el('span', { class: 'gc-label' }, 'Watch on'),
          g.broadcasts.length
            ? el('ul', { class: 'pills' }, g.broadcasts.map((b) => el('li', {}, b.name)))
            : el('span', { class: 'muted' }, 'Channel to be announced')),
        el('div', { class: 'gc-actions' },
          actions,
          g.timeValid ? calendarMenu(g, title) : null));
    });

    const linkBtn = (href, label, cls = '') => {
      const a = newWindowLink(href, label, `link-row ${cls}`);
      a.append(icon('external'));
      return el('li', {}, a);
    };

    body.replaceChildren(
      el('p', {}, 'Where to watch the next games and how to get tickets. Times are in your local time zone.'),
      el('h3', {}, 'Upcoming games'),
      games.length ? el('div', { class: 'game-cards' }, cards) : el('p', { class: 'empty' }, 'No upcoming games are scheduled.'),

      el('h3', {}, 'Where each channel streams'),
      el('div', { class: 'card' },
        el('dl', { class: 'stream-list' },
          el('dt', {}, 'ESPN and ABC'), el('dd', {}, 'ESPN app'),
          el('dt', {}, 'NBC'), el('dd', {}, 'Peacock'),
          el('dt', {}, 'Prime Video'), el('dd', {}, 'Prime Video app'),
          el('dt', {}, 'NBA TV and League Pass'), el('dd', {}, 'NBA app')),
        el('p', { class: 'muted small' }, 'League Pass blacks out local and national games. Local Clippers channels can change during the season, so please check the official site for the latest.'),
        el('ul', { class: 'link-list' },
          linkBtn('https://www.nba.com/clippers', 'Official Clippers site'),
          linkBtn('https://www.nba.com/watch', 'NBA ways to watch'))),

      el('h3', {}, 'Tickets'),
      el('div', { class: 'card' },
        el('p', {}, 'Official tickets are sold through the Clippers. Resale links go to Vivid Seats through ESPN. Prices can change at any time.'),
        el('ul', { class: 'link-list' },
          linkBtn(TICKETS_OFFICIAL, 'Official Clippers tickets'),
          linkBtn('https://www.ticketmaster.com/search?q=LA%20Clippers', 'Search Ticketmaster'))),

      el('h3', {}, `Getting to ${ARENA.name}`),
      el('div', { class: 'card' },
        el('p', {}, icon('pin'), ` ${ARENA.address}`),
        el('p', { class: 'muted small' }, "Please check the arena's own guide before you go, since shuttle and parking details can change."),
        el('ul', { class: 'link-list' },
          linkBtn(`${mapsBase}&travelmode=transit`, 'Transit directions'),
          linkBtn(`${mapsBase}&travelmode=bicycling`, 'Bike directions'),
          linkBtn(`${mapsBase}&travelmode=driving`, 'Driving directions'),
          linkBtn('https://www.intuitdome.com', 'Official arena guide'),
          linkBtn('https://www.metro.net', 'LA Metro trip planner'))),
      stamp());
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('upcoming games', () => { state.schedule = null; renderWatch(); }));
  }
}

/* ---------- start ---------- */

const startTab = location.hash.replace('#', '');
selectTab(renderers[startTab] ? startTab : 'game', { updateHash: false });
window.addEventListener('hashchange', () => {
  const name = location.hash.replace('#', '');
  if (renderers[name] && name !== currentTab()) selectTab(name, { updateHash: false });
});

// Fill in the record in the header without waiting for the Standings tab.
if (!state.loaded.standings) {
  getJSON(STANDINGS_URL).then((data) => {
    for (const c of data.children || []) {
      const e = (c.standings?.entries || []).find((x) => String(x.team?.id) === TEAM_ID);
      if (!e) continue;
      const stat = (n) => e.stats?.find((s) => s.name === n)?.displayValue;
      $('#team-summary').textContent = `LA Clippers · ${stat('wins')}-${stat('losses')} · ${c.name}`;
    }
  }).catch(() => {});
}
