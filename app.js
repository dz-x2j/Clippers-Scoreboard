// Clippers Scoreboard. Plain JavaScript with no build step.
// Scores and stats come from ESPN's public feeds.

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

/* ---------- tabs ---------- */

const tabs = [...document.querySelectorAll('[role="tab"]')];
const renderers = {
  game: () => refreshGame(),
  schedule: () => renderSchedule(),
  players: () => renderPlayers(),
  standings: () => renderStandings(),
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
    renderGame(featured, summary, next, Boolean(pinned));

    const live = featured && featured.state === 'in' && !pinned;
    const soon = next && next.date.getTime() - Date.now() < 30 * 60e3;
    scheduleLive(live ? 15000 : soon ? 30000 : 5 * 60e3);
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('the game', () => refreshGame()));
    scheduleLive(60000);
  }
}

function renderGame(game, summary, next, pinned) {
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
    out.push(scoreCard(game, summary));
  }
  if (next && !pinned && (!game || game.state !== 'in')) out.push(nextCard(next));
  if (game && summary) {
    out.push(teamStatsSection(game, summary), boxScoreSection(summary), playsSection(game, summary));
  } else if (game) {
    out.push(el('p', { class: 'empty' }, 'Detailed stats are not available for this game yet.'));
  }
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
  const statusLabel = st === 'in' ? 'Live' : st === 'post' ? 'Final' : 'Upcoming';
  const side = (t) => el('div', { class: `sb-team ${t.id === TEAM_ID ? 'is-clippers' : ''}` },
    logoImg(t, 64, true),
    el('span', { class: 'name' }, t.name),
    t.record ? el('span', { class: 'muted small' }, t.record) : null,
    st !== 'pre' ? el('span', { class: 'sb-score' }, t.score ?? '0') : null);

  const card = el('section', { class: 'card scorecard', 'aria-labelledby': 'score-heading' },
    el('h3', { id: 'score-heading', class: 'sr-only' }, `${away.name} at ${home.name}`),
    el('p', { class: 'small' },
      el('span', { class: `status-pill ${st === 'in' ? 'live' : ''}` }, statusLabel), ' ',
      el('span', { class: 'muted' }, `${fmtLong.format(game.date)} · ${[game.venue, game.city].filter(Boolean).join(', ')}`)),
    el('div', { class: 'scoreboard' },
      side(away),
      el('div', { class: 'sb-mid' },
        el('div', { class: 'clock' }, st === 'pre' ? fmtTime.format(game.date) : detail),
        el('div', { class: 'muted small' }, 'at')),
      side(home)));

  if (away.linescores?.length) {
    const n = Math.max(away.linescores.length, home.linescores.length);
    const head = el('tr', {}, el('th', { scope: 'col' }, 'Team'));
    for (let i = 0; i < n; i++) head.append(el('th', { scope: 'col' }, i < 4 ? `Q${i + 1}` : `OT${i - 3 > 1 ? i - 3 : ''}`));
    head.append(el('th', { scope: 'col' }, 'Total'));
    const row = (t) => {
      const tr = el('tr', {}, el('th', { scope: 'row' }, t.abbr || t.short));
      for (let i = 0; i < n; i++) tr.append(el('td', {}, t.linescores[i] ?? '-'));
      tr.append(el('td', {}, el('strong', {}, t.score ?? '')));
      return tr;
    };
    card.append(tableWrap('Score by quarter',
      el('table', {}, el('caption', { class: 'sr-only' }, 'Score by quarter'), el('thead', {}, head), el('tbody', {}, row(away), row(home)))));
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

function nextCard(g) {
  return el('section', { class: 'card', 'aria-labelledby': 'next-heading' },
    el('h3', { id: 'next-heading', style: 'margin-top:0' }, 'Next game'),
    el('p', {}, el('span', { class: 'team-cell' }, logoImg(g.them, 24),
      el('strong', {}, `${g.home ? 'vs' : 'at'} ${g.them.name}`))),
    el('p', {}, `${fmtLong.format(g.date)} at ${g.timeValid ? fmtTime.format(g.date) : 'a time to be announced'}`,
      el('br'), el('span', { class: 'muted' }, [g.venue, g.city].filter(Boolean).join(', '))),
    g.timeValid ? el('p', { class: 'countdown', role: 'timer' }, `Tip-off in ${countdown(g.date)}`) : null,
    el('p', {}, el('strong', {}, 'Watch on '), g.broadcasts.length ? g.broadcasts.map((b) => b.name).join(', ') : 'Channel to be announced'),
    el('div', { class: 'btn-row' },
      el('button', { class: 'btn', type: 'button', onclick: () => selectTab('watch') }, 'How to watch and tickets')));
}

function teamStatsSection(game, summary) {
  const teams = summary.boxscore?.teams || [];
  if (teams.length < 2 || !teams[0].statistics?.length) return null;
  const awayT = teams.find((t) => t.homeAway === 'away') || teams[0];
  const homeT = teams.find((t) => t.homeAway === 'home') || teams[1];
  const skip = new Set(['teamTurnovers', 'totalTurnovers', 'totalTechnicalFouls', 'technicalFouls', 'flagrantFouls', 'leadChanges', 'leadPercentage']);
  const rows = awayT.statistics.filter((s) => !skip.has(s.name)).map((s) => {
    const other = homeT.statistics.find((x) => x.name === s.name);
    return el('tr', {}, el('th', { scope: 'row' }, s.label || s.abbreviation || s.name),
      el('td', {}, s.displayValue ?? '-'), el('td', {}, other?.displayValue ?? '-'));
  });
  return el('section', {},
    el('h3', {}, 'Team stats'),
    tableWrap('Team stats', el('table', {},
      el('caption', { class: 'sr-only' }, 'Team stats comparison'),
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Stat'),
        el('th', { scope: 'col' }, awayT.team?.abbreviation || 'Away'),
        el('th', { scope: 'col' }, homeT.team?.abbreviation || 'Home'))),
      el('tbody', {}, rows))));
}

function boxScoreSection(summary) {
  const groups = [...(summary.boxscore?.players || [])];
  if (!groups.length) return null;
  groups.sort((a, b) => Number(String(b.team?.id) === TEAM_ID) - Number(String(a.team?.id) === TEAM_ID));
  const section = el('section', {}, el('h3', {}, 'Player stats'));
  for (const grp of groups) {
    const s = grp.statistics?.[0];
    if (!s) continue;
    const labels = s.labels || [];
    const teamName = grp.team?.displayName || 'Team';
    const tbody = el('tbody', {});
    const addGroup = (title, list) => {
      if (!list.length) return;
      tbody.append(el('tr', { class: 'group-row' }, el('th', { scope: 'colgroup', colspan: labels.length + 1 }, title)));
      for (const a of list) {
        const name = el('th', { scope: 'row' }, a.athlete?.displayName || 'Player',
          a.athlete?.position?.abbreviation ? el('span', { class: 'muted small' }, ` ${a.athlete.position.abbreviation}`) : null);
        if (a.didNotPlay || !a.stats?.length) {
          tbody.append(el('tr', {}, name,
            el('td', { class: 'left muted', colspan: labels.length }, `Did not play${a.reason ? `: ${a.reason.toLowerCase()}` : ''}`)));
        } else {
          tbody.append(el('tr', {}, name, labels.map((_, i) => el('td', {}, a.stats[i] ?? '-'))));
        }
      }
    };
    const athletes = s.athletes || [];
    addGroup('Starters', athletes.filter((a) => a.starter));
    addGroup('Bench', athletes.filter((a) => !a.starter));
    if (s.totals?.length) {
      tbody.append(el('tr', { class: 'total-row' }, el('th', { scope: 'row' }, 'Team totals'),
        labels.map((_, i) => el('td', {}, s.totals[i] || ''))));
    }
    section.append(
      el('h4', {}, teamName),
      tableWrap(`${teamName} player stats`, el('table', {},
        el('caption', { class: 'sr-only' }, `${teamName} player stats`),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Player'), labels.map((l) => el('th', { scope: 'col' }, l)))),
        tbody), 'sticky-col'));
  }
  return section;
}

function playsSection(game, summary) {
  const plays = summary.plays || [];
  if (!plays.length) return null;
  const hc = summary.header?.competitions?.[0];
  const abbr = (side) => hc?.competitors?.find((c) => c.homeAway === side)?.team?.abbreviation || side;
  const recent = plays.slice(-40).reverse();
  return el('section', {},
    el('h3', {}, game.state === 'in' ? 'Play-by-play' : 'Final plays'),
    el('p', { class: 'muted small' }, 'Newest plays are listed first.'),
    el('div', { class: 'card' },
      el('ol', { class: 'plays', reversed: true }, recent.map((p) => el('li', { class: p.scoringPlay ? 'scoring' : '' },
        el('span', { class: 'muted small' }, `${p.period?.displayValue?.replace(' Quarter', '') || ''} ${p.clock?.displayValue || ''}`),
        el('span', {}, p.text || ''),
        el('span', { class: 'small play-score' }, `${abbr('away')} ${p.awayScore} · ${abbr('home')} ${p.homeScore}`))))));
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

    const rows = list.map((g) => {
      let result;
      if (g.state === 'post') {
        const won = g.us.winner;
        result = el('td', { class: 'left' },
          el('span', { class: won ? 'result-w' : 'result-l' }, won ? 'W' : 'L'),
          ` ${g.us.score}-${g.them.score}`,
          el('span', { class: 'sr-only' }, won ? ' (win)' : ' (loss)'));
      } else if (g.state === 'in') {
        result = el('td', { class: 'left' }, el('span', { class: 'tag' }, 'Live'), ` ${g.us.score}-${g.them.score}`);
      } else if (/POSTPONED|CANCELED/.test(g.statusName)) {
        result = el('td', { class: 'left' }, g.detail);
      } else {
        result = el('td', { class: 'left' }, g.timeValid ? fmtTime.format(g.date) : 'Time to be announced');
      }
      const actions = el('td', { class: 'left' });
      if (g.state === 'post' || g.state === 'in') {
        actions.append(el('button', { class: 'btn', type: 'button',
          'aria-label': `Box score, ${fmtDate.format(g.date)} ${g.home ? 'vs' : 'at'} ${g.them.name}`,
          onclick: () => { state.pinnedGameId = g.state === 'in' ? null : g.id; selectTab('game'); window.scrollTo(0, 0); } }, 'Box score'));
      } else if (g.timeValid) {
        actions.append(newWindowLink(googleCalUrl(g), 'Add to calendar', 'btn'));
      }
      return el('tr', {},
        el('th', { scope: 'row' }, fmtDate.format(g.date)),
        el('td', { class: 'left' }, el('span', { class: 'team-cell' }, logoImg(g.them, 24), `${g.home ? 'vs' : 'at'} ${g.them.name}`)),
        result,
        el('td', { class: 'left' }, g.state === 'post' ? '' : g.broadcasts.map((b) => b.name).join(', ') || 'To be announced'),
        actions);
    });

    body.replaceChildren(
      el('p', {}, `Season record: ${wins} wins and ${done.length - wins} losses. Times are shown in your local time zone.`),
      el('div', { class: 'toolbar', role: 'group', 'aria-label': 'Filter games' },
        filters.map(([key, label]) => el('button', { class: 'chip', type: 'button', id: `sched-${key}`,
          'aria-pressed': String(state.scheduleFilter === key),
          onclick: () => { state.scheduleFilter = key; renderSchedule().then(() => $(`#sched-${key}`)?.focus()); } }, label))),
      list.length ? tableWrap('Schedule', el('table', {},
        el('caption', { class: 'sr-only' }, 'Clippers schedule and results'),
        el('thead', {}, el('tr', {}, ['Date', 'Opponent', 'Result or time', 'Channels', 'More'].map((h) => el('th', { scope: 'col', class: 'left' }, h)))),
        el('tbody', {}, rows))) : el('p', { class: 'empty' }, 'No games match this filter.'),
      stamp());
  } catch (err) {
    console.error(err);
    body.replaceChildren(errorBox('the schedule', () => renderSchedule(true)));
  }
}

/* ---------- Players tab ---------- */

const PLAYER_COLS = ['GP', 'MIN', 'PTS', 'REB', 'AST', 'STL', 'BLK', 'TO', 'FG%', '3P%', 'FT%'];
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
      injurySection.append(tableWrap('Injury report', el('table', {},
        el('caption', { class: 'sr-only' }, 'Clippers injury report'),
        el('thead', {}, el('tr', {}, ['Player', 'Status', 'Reason', 'Updated'].map((h) => el('th', { scope: 'col', class: 'left' }, h)))),
        el('tbody', {}, hurt.map((p) => {
          const d = details[String(p.id)];
          return el('tr', {},
            el('th', { scope: 'row' }, p.name),
            el('td', { class: 'left' }, el('span', { class: 'tag' }, p.injury.status || d?.status || 'Listed')),
            el('td', { class: 'left' }, d?.details?.type || 'Not given'),
            el('td', { class: 'left' }, p.injury.date ? fmtDate.format(new Date(p.injury.date)) : ''));
        })))));
    }

    body.replaceChildren(
      injurySection,
      el('h3', {}, 'Season averages'),
      el('p', { class: 'muted small' }, 'Select a column heading to sort. Select it again to reverse the order.'),
      tableWrap('Season averages', el('table', {},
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

async function renderStandings() {
  const body = $('#standings-body');
  try {
    const data = await getJSON(STANDINGS_URL);
    const confs = (data.children || []).map((c) => ({
      name: c.name,
      rows: (c.standings?.entries || []).map((e) => {
        const stat = (n) => e.stats?.find((s) => s.name === n || s.type === n)?.displayValue ?? '-';
        return {
          id: String(e.team?.id), name: e.team?.displayName || '', logo: e.team?.logos?.[0]?.href || '',
          seed: parseInt(stat('playoffSeed'), 10) || 99, w: stat('wins'), l: stat('losses'), pct: stat('winPercent'),
          gb: stat('gamesBehind'), home: stat('home'), road: stat('road'), l10: stat('lasttengames'), streak: stat('streak'),
        };
      }).sort((a, b) => a.seed - b.seed),
    }));
    confs.sort((a, b) => Number(b.rows.some((r) => r.id === TEAM_ID)) - Number(a.rows.some((r) => r.id === TEAM_ID)));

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
    for (const c of confs) {
      out.push(el('h3', {}, c.name),
        tableWrap(`${c.name} standings`, el('table', {},
          el('caption', { class: 'sr-only' }, `${c.name} standings`),
          el('thead', {}, el('tr', {},
            el('th', { scope: 'col' }, 'Seed'), el('th', { scope: 'col', class: 'left' }, 'Team'),
            [['W', 'Wins'], ['L', 'Losses'], ['PCT', 'Win percentage'], ['GB', 'Games behind'], ['Home', 'Home record'],
              ['Road', 'Road record'], ['L10', 'Last ten games'], ['Strk', 'Streak']]
              .map(([h, t]) => el('th', { scope: 'col' }, el('abbr', { title: t }, h))))),
          el('tbody', {}, c.rows.map((r) => el('tr', {
            class: [r.id === TEAM_ID ? 'is-us' : '', r.seed === 7 || r.seed === 11 ? 'cutline' : ''].join(' ').trim() || null },
            el('td', { class: 'left' }, r.seed === 99 ? '-' : r.seed),
            el('th', { scope: 'row', class: 'left' }, el('span', { class: 'team-cell' },
              logoImg(r, 24),
              r.name, r.id === TEAM_ID ? el('span', { class: 'tag' }, 'Clippers') : null)),
            [r.w, r.l, r.pct, r.gb, r.home, r.road, r.l10, r.streak].map((v) => el('td', {}, v))))))));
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

const STREAMING = [
  [/^(espn|abc)/i, 'the ESPN app'],
  [/^(nbc|peacock)/i, 'Peacock'],
  [/prime|amazon/i, 'Prime Video'],
  [/nba tv/i, 'the NBA app'],
  [/league pass/i, 'the NBA app'],
];

function streamHint(name) {
  const hit = STREAMING.find(([re]) => re.test(name));
  return hit ? `${name} (stream on ${hit[1]})` : name;
}

async function renderWatch() {
  const body = $('#watch-body');
  try {
    const games = upcoming(await loadSchedule()).slice(0, 12);
    const mapsBase = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${ARENA.name}, ${ARENA.address}`)}`;

    const cards = games.map((g) => {
      const where = [g.venue, g.city].filter(Boolean).join(', ');
      const title = `${g.home ? 'vs' : 'at'} ${g.them.name}`;
      return el('article', { class: 'card' },
        el('h4', {}, el('span', { class: 'team-cell' }, logoImg(g.them, 24), title)),
        el('dl', { class: 'facts' },
          el('dt', {}, 'When'), el('dd', {}, `${fmtDate.format(g.date)}, ${g.timeValid ? fmtTime.format(g.date) : 'time to be announced'}`),
          el('dt', {}, 'Where'), el('dd', {}, where || 'To be announced', g.home ? el('span', { class: 'tag', style: 'margin-left:.4rem' }, 'Home') : null),
          el('dt', {}, 'Watch'), el('dd', {}, g.broadcasts.length ? g.broadcasts.map((b) => streamHint(b.name)).join(', ') : 'Channel to be announced'),
          el('dt', {}, 'Tickets'), el('dd', {}, g.ticketSummary ? `${g.ticketSummary} on the resale market` : 'See the links below')),
        el('div', { class: 'btn-row' },
          g.home ? newWindowLink(TICKETS_OFFICIAL, el('span', {}, 'Official tickets', el('span', { class: 'sr-only' }, `, ${title}`)), 'btn primary') : null,
          g.ticketUrl ? newWindowLink(g.ticketUrl, el('span', {}, 'Resale tickets', el('span', { class: 'sr-only' }, `, ${title}`)), 'btn') : null,
          g.timeValid ? newWindowLink(googleCalUrl(g), el('span', {}, 'Google Calendar', el('span', { class: 'sr-only' }, `, ${title}`)), 'btn') : null,
          g.timeValid ? el('button', { class: 'btn', type: 'button', onclick: () => downloadIcs(g),
            'aria-label': `Download calendar file, ${title}` }, 'Calendar file') : null));
    });

    body.replaceChildren(
      el('p', {}, 'Channels, ticket links, and calendar buttons for the next games. Times are shown in your local time zone.'),
      el('h3', {}, 'Upcoming games'),
      games.length ? el('div', { class: 'game-cards' }, cards) : el('p', { class: 'empty' }, 'No upcoming games are scheduled.'),

      el('h3', {}, 'How to watch'),
      el('div', { class: 'card' },
        el('p', {}, 'The channel for each game is listed above. Here is where each one usually streams.'),
        el('ul', {},
          el('li', {}, el('strong', {}, 'ESPN and ABC games'), ' stream on the ESPN app.'),
          el('li', {}, el('strong', {}, 'NBC games'), ' stream on Peacock.'),
          el('li', {}, el('strong', {}, 'Prime Video games'), ' stream on Prime Video.'),
          el('li', {}, el('strong', {}, 'NBA TV and NBA League Pass'), ' stream on the NBA app. League Pass blacks out local and national games.'),
          el('li', {}, el('strong', {}, 'Local Clippers broadcasts'), ' can change during the season. Please check the official broadcast page for the latest.')),
        el('div', { class: 'btn-row' },
          newWindowLink('https://www.nba.com/clippers', 'Official Clippers site', 'btn'),
          newWindowLink('https://www.nba.com/watch', 'NBA ways to watch', 'btn'))),

      el('h3', {}, 'Tickets'),
      el('div', { class: 'card' },
        el('p', {}, 'Official tickets are sold through the Clippers. Resale links go to Vivid Seats through ESPN. Prices can change at any time.'),
        el('div', { class: 'btn-row' },
          newWindowLink(TICKETS_OFFICIAL, 'Official Clippers tickets', 'btn primary'),
          newWindowLink('https://www.ticketmaster.com/search?q=LA%20Clippers', 'Search Ticketmaster', 'btn'))),

      el('h3', {}, `Getting to ${ARENA.name}`),
      el('div', { class: 'card' },
        el('p', {}, `${ARENA.name} is at ${ARENA.address}. Please check the arena's own guide before you go, since shuttle and parking details can change.`),
        el('div', { class: 'btn-row' },
          newWindowLink(`${mapsBase}&travelmode=transit`, 'Transit directions', 'btn'),
          newWindowLink(`${mapsBase}&travelmode=bicycling`, 'Bike directions', 'btn'),
          newWindowLink(`${mapsBase}&travelmode=driving`, 'Driving directions', 'btn'),
          newWindowLink('https://www.intuitdome.com', 'Official arena guide', 'btn'),
          newWindowLink('https://www.metro.net', 'LA Metro trip planner', 'btn'))),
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
