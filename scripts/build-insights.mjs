// Builds data/insights.json: season analytics for the Clippers.
// It reads every finished game's box score and play-by-play from ESPN's public feeds.
// Runs on a schedule in GitHub Actions. Needs Node 20 or newer and no packages.

import { mkdir, writeFile } from 'node:fs/promises';

const OUT = process.argv[2] || 'data/insights.json';
const TEAM = '12';
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const STANDINGS = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings';

async function getJSON(url, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} for ${url}`);
      return await res.json();
    } catch (err) {
      if (i >= tries - 1) throw err;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i]); } catch (err) { console.warn(`Skipped: ${err.message}`); out[i] = null; }
    }
  }));
  return out;
}

const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const pair = (v) => String(v || '0-0').split('-').map(num);
const round = (v, d = 1) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);

// One possession ends with a shot that is not rebounded by the offense, a turnover, or free throws.
const possessions = (t) => t.fga + 0.44 * t.fta - t.oreb + t.tov;

function teamLine(box, header) {
  const stat = (name) => box.statistics.find((s) => s.name === name)?.displayValue;
  const [fgm, fga] = pair(stat('fieldGoalsMade-fieldGoalsAttempted'));
  const [tpm, tpa] = pair(stat('threePointFieldGoalsMade-threePointFieldGoalsAttempted'));
  const [ftm, fta] = pair(stat('freeThrowsMade-freeThrowsAttempted'));
  return {
    pts: num(header.score), fgm, fga, tpm, tpa, ftm, fta,
    oreb: num(stat('offensiveRebounds')), dreb: num(stat('defensiveRebounds')),
    tov: num(stat('turnovers') ?? stat('totalTurnovers')),
    quarters: (header.linescores || []).map((l) => num(l.displayValue)),
  };
}

function clockSeconds(text) {
  const s = String(text || '0');
  if (s.includes(':')) { const [m, sec] = s.split(':'); return num(m) * 60 + num(sec); }
  return num(s);
}

// Works out which five Clippers were on the floor for each stretch of a game.
// The play-by-play lists substitutions but not who starts each quarter, so that
// part is worked out from who appears in plays before being subbed in.
function lineupStints(summary, players, usHome) {
  const mine = new Set(players.map((p) => p.id));
  const starters = players.filter((p) => p.starter).map((p) => p.id);
  const byPeriod = new Map();
  for (const p of summary.plays || []) {
    const n = p.period?.number;
    if (!byPeriod.has(n)) byPeriod.set(n, []);
    byPeriod.get(n).push(p);
  }
  const stints = [];
  let periodsUsed = 0;
  let prevUs = 0;
  let prevThem = 0;
  for (const [period, plays] of [...byPeriod.entries()].sort((a, b) => a[0] - b[0])) {
    const isSub = (p) => p.type?.text === 'Substitution' && String(p.team?.id) === TEAM;
    const ids = (p) => (p.participants || []).map((x) => String(x.athlete?.id));
    let start;
    if (period === 1 && starters.length === 5) {
      start = new Set(starters);
    } else {
      start = new Set();
      const cameIn = new Set();
      for (const p of plays) {
        if (isSub(p)) {
          const [entering, leaving] = ids(p);
          if (leaving && !cameIn.has(leaving)) start.add(leaving);
          if (entering) cameIn.add(entering);
        } else if (!/technical|ejection|timeout|challenge/i.test(p.type?.text || '')) {
          for (const id of ids(p)) if (mine.has(id) && !cameIn.has(id)) start.add(id);
        }
      }
    }
    const endUs = () => { const last = plays[plays.length - 1]; return usHome ? last.homeScore : last.awayScore; };
    const endThem = () => { const last = plays[plays.length - 1]; return usHome ? last.awayScore : last.homeScore; };
    if (start.size !== 5) { prevUs = endUs(); prevThem = endThem(); continue; }
    periodsUsed++;
    const length = period <= 4 ? 720 : 300;
    let on = new Set(start);
    let lastClock = length;
    let cur = { ids: [...on].sort(), sec: 0, pf: 0, pa: 0 };
    for (const p of plays) {
      const clock = Math.min(clockSeconds(p.clock?.displayValue), length);
      if (clock < lastClock) { cur.sec += lastClock - clock; lastClock = clock; }
      const us = usHome ? p.homeScore : p.awayScore;
      const them = usHome ? p.awayScore : p.homeScore;
      if (us > prevUs) cur.pf += us - prevUs;
      if (them > prevThem) cur.pa += them - prevThem;
      prevUs = Math.max(prevUs, us); prevThem = Math.max(prevThem, them);
      if (isSub(p)) {
        const [entering, leaving] = ids(p);
        stints.push(cur);
        on.delete(leaving); on.add(entering);
        cur = { ids: [...on].sort(), sec: 0, pf: 0, pa: 0 };
      }
    }
    stints.push(cur);
  }
  return { stints: stints.filter((s) => s.ids.length === 5 && s.sec > 0), periodsUsed, periods: byPeriod.size };
}

/* ---------- gather ---------- */

const schedule = await getJSON(`${SITE}/teams/${TEAM}/schedule`);
const finished = (schedule.events || [])
  .filter((e) => e.competitions?.[0]?.status?.type?.state === 'post')
  .sort((a, b) => new Date(a.date) - new Date(b.date));
if (!finished.length) { console.error('No finished games yet.'); process.exit(1); }

const summaries = await mapLimit(finished, 6, (e) => getJSON(`${SITE}/summary?event=${e.id}`));

const games = [];
const playerTotals = new Map();
const lineupTotals = new Map();
let periodsUsed = 0;
let periodsTotal = 0;
let pmChecked = 0;
let pmMatched = 0;

finished.forEach((ev, i) => {
  const s = summaries[i];
  const comp = s?.header?.competitions?.[0];
  const boxTeams = s?.boxscore?.teams || [];
  if (!comp || boxTeams.length < 2 || !boxTeams[0].statistics?.length) return;
  const usH = comp.competitors.find((c) => String(c.team?.id) === TEAM);
  const themH = comp.competitors.find((c) => c !== usH);
  const usB = boxTeams.find((t) => String(t.team?.id) === TEAM);
  const themB = boxTeams.find((t) => t !== usB);
  if (!usH || !themH || !usB || !themB) return;
  const us = teamLine(usB, usH);
  const them = teamLine(themB, themH);
  // The Clippers' own possessions, so these numbers match the league comparison below.
  const poss = possessions(us);
  const overtime = Math.max(0, us.quarters.length - 4);
  const game = {
    id: ev.id, date: ev.date, opp: themH.team.abbreviation, oppName: themH.team.displayName,
    home: usH.homeAway === 'home', win: us.pts > them.pts, us, them, poss, overtime,
    played: new Set(),
  };

  const grp = (s.boxscore.players || []).find((g) => String(g.team?.id) === TEAM)?.statistics?.[0];
  const players = [];
  if (grp) {
    const col = (label) => grp.labels.indexOf(label);
    for (const a of grp.athletes || []) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const g = (label) => a.stats[col(label)];
      const [fgm, fga] = pair(g('FG'));
      const [tpm] = pair(g('3PT'));
      const [ftm, fta] = pair(g('FT'));
      const line = { id: String(a.athlete.id), name: a.athlete.displayName, starter: a.starter,
        min: num(g('MIN')), pts: num(g('PTS')), fgm, fga, tpm, ftm, fta, tov: num(g('TO')),
        reb: num(g('REB')), ast: num(g('AST')), pm: num(g('+/-')) };
      if (line.min <= 0) continue;
      players.push(line);
      game.played.add(line.id);
      if (!playerTotals.has(line.id)) playerTotals.set(line.id, { id: line.id, name: line.name, lines: [] });
      playerTotals.get(line.id).lines.push({ ...line, teamMin: 240 + 25 * overtime,
        teamUsed: us.fga + 0.44 * us.fta + us.tov });
    }
  }

  if (players.length) {
    const { stints, periodsUsed: used, periods } = lineupStints(s, players, game.home);
    periodsUsed += used; periodsTotal += periods;
    const pm = new Map();
    for (const st of stints) {
      const key = st.ids.join('-');
      if (!lineupTotals.has(key)) lineupTotals.set(key, { ids: st.ids, sec: 0, pf: 0, pa: 0, games: new Set() });
      const t = lineupTotals.get(key);
      t.sec += st.sec; t.pf += st.pf; t.pa += st.pa; t.games.add(ev.id);
      for (const id of st.ids) pm.set(id, (pm.get(id) || 0) + st.pf - st.pa);
    }
    if (used === periods) {
      for (const p of players) { pmChecked++; if (Math.abs((pm.get(p.id) || 0) - p.pm) <= 2) pmMatched++; }
    }
  }
  games.push(game);
});

/* ---------- team numbers ---------- */

function rate(list) {
  const pf = sum(list, (g) => g.us.pts); const pa = sum(list, (g) => g.them.pts);
  const poss = sum(list, (g) => g.poss);
  const minutes = sum(list, (g) => 48 + 5 * g.overtime);
  const f = (side, other) => {
    const fga = sum(list, (g) => g[side].fga);
    return {
      efg: round(100 * (sum(list, (g) => g[side].fgm) + 0.5 * sum(list, (g) => g[side].tpm)) / fga),
      tov: round(100 * sum(list, (g) => g[side].tov) / poss),
      oreb: round(100 * sum(list, (g) => g[side].oreb) / (sum(list, (g) => g[side].oreb) + sum(list, (g) => g[other].dreb))),
      ftr: round(100 * sum(list, (g) => g[side].ftm) / fga),
    };
  };
  return {
    games: list.length, wins: list.filter((g) => g.win).length,
    ortg: round(100 * pf / poss), drtg: round(100 * pa / poss), net: round(100 * (pf - pa) / poss),
    pace: round(48 * poss / minutes), ppg: round(pf / list.length), oppPpg: round(pa / list.length),
    offense: f('us', 'them'), defense: f('them', 'us'),
  };
}

const record = (list) => ({ w: list.filter((g) => g.win).length, l: list.filter((g) => !g.win).length });
const after = (g, n) => sum(g.us.quarters.slice(0, n), (x) => x) - sum(g.them.quarters.slice(0, n), (x) => x);
const rested = games.map((g, i) => (i === 0 ? 3 : (new Date(g.date) - new Date(games[i - 1].date)) / 86400e3));

const splits = [
  { label: 'At home', ...record(games.filter((g) => g.home)) },
  { label: 'On the road', ...record(games.filter((g) => !g.home)) },
  { label: 'Games decided by 5 points or fewer', ...record(games.filter((g) => Math.abs(g.us.pts - g.them.pts) <= 5)) },
  { label: 'Games decided by 15 points or more', ...record(games.filter((g) => Math.abs(g.us.pts - g.them.pts) >= 15)) },
  { label: 'Leading at halftime', ...record(games.filter((g) => after(g, 2) > 0)) },
  { label: 'Trailing at halftime', ...record(games.filter((g) => after(g, 2) < 0)) },
  { label: 'Leading after three quarters', ...record(games.filter((g) => after(g, 3) > 0)) },
  { label: 'Trailing after three quarters', ...record(games.filter((g) => after(g, 3) < 0)) },
  { label: 'Second night of a back-to-back', ...record(games.filter((g, i) => rested[i] < 1.5)) },
  { label: 'With at least one day of rest', ...record(games.filter((g, i) => rested[i] >= 1.5)) },
];

const quarterAvg = (side) => [0, 1, 2, 3].map((q) => round(sum(games, (g) => g[side].quarters[q] || 0) / games.length));
const halves = {
  first: round(sum(games, (g) => after(g, 2)) / games.length),
  second: round(sum(games, (g) => (after(g, 4) - after(g, 2))) / games.length),
};

/* ---------- league comparison ---------- */

let league = {};
let ranks = {};
try {
  const standings = await getJSON(STANDINGS);
  const entries = (standings.children || []).flatMap((c) => c.standings?.entries || []);
  const stats = await mapLimit(entries, 6, (e) => getJSON(`${SITE}/teams/${e.team.id}/statistics`));
  entries.forEach((e, i) => {
    const cats = stats[i]?.results?.stats?.categories;
    if (!cats) return;
    const v = (name) => cats.flatMap((c) => c.stats).find((x) => x.name === name)?.value ?? 0;
    const st = (name) => e.stats.find((x) => x.name === name)?.value ?? 0;
    const gp = v('gamesPlayed') || 1;
    const poss = v('fieldGoalsAttempted') + 0.44 * v('freeThrowsAttempted') - v('offensiveRebounds') + v('turnovers');
    league[e.team.id] = {
      abbr: e.team.abbreviation, name: e.team.displayName,
      ortg: round(100 * v('points') / poss), drtg: round(100 * st('avgPointsAgainst') * gp / poss),
      net: round(100 * (v('points') - st('avgPointsAgainst') * gp) / poss),
      pace: round(poss / gp),
      efg: round(100 * (v('fieldGoalsMade') + 0.5 * v('threePointFieldGoalsMade')) / v('fieldGoalsAttempted')),
      tov: round(100 * v('turnovers') / poss),
      orebPg: round(v('offensiveRebounds') / gp), ftr: round(100 * v('freeThrowsMade') / v('fieldGoalsAttempted')),
      threePct: round(v('threePointPct')), ppg: round(v('points') / gp), oppPpg: round(st('avgPointsAgainst')),
    };
  });
  const lowerIsBetter = new Set(['drtg', 'tov', 'oppPpg']);
  for (const key of ['ortg', 'drtg', 'net', 'pace', 'efg', 'tov', 'orebPg', 'ftr', 'threePct', 'ppg', 'oppPpg']) {
    const sorted = Object.entries(league).sort((a, b) => (lowerIsBetter.has(key) ? a[1][key] - b[1][key] : b[1][key] - a[1][key]));
    sorted.forEach(([id], i) => { (ranks[id] ||= {})[key] = i + 1; });
  }
  for (const id of Object.keys(league)) league[id].ranks = ranks[id];
} catch (err) {
  console.warn(`League comparison skipped: ${err.message}`);
}

/* ---------- players ---------- */

const playerRows = [...playerTotals.values()].map((p) => {
  const agg = (lines) => {
    const t = (k) => sum(lines, (l) => l[k]);
    const shots = t('fga') + 0.44 * t('fta');
    return {
      gp: lines.length, min: round(t('min') / lines.length), pts: round(t('pts') / lines.length),
      reb: round(t('reb') / lines.length), ast: round(t('ast') / lines.length),
      ts: shots ? round(100 * t('pts') / (2 * shots)) : null,
      efg: t('fga') ? round(100 * (t('fgm') + 0.5 * t('tpm')) / t('fga')) : null,
      usg: t('min') ? round(100 * (shots + t('tov')) * (t('teamMin') / 5) / (t('min') * t('teamUsed'))) : null,
      pm: round(t('pm') / lines.length), totalMin: t('min'),
    };
  };
  return { id: p.id, name: p.name, season: agg(p.lines), last5: agg(p.lines.slice(-5)) };
}).sort((a, b) => b.season.totalMin - a.season.totalMin);

const nameOf = new Map(playerRows.map((p) => [p.id, p.name]));

const withWithout = playerRows.slice(0, 8).map((p) => {
  const part = (list) => ({ ...record(list), margin: list.length ? round(sum(list, (g) => g.us.pts - g.them.pts) / list.length) : null });
  return { name: p.name, played: part(games.filter((g) => g.played.has(p.id))), missed: part(games.filter((g) => !g.played.has(p.id))) };
}).filter((x) => x.missed.w + x.missed.l > 0);

const lineups = [...lineupTotals.values()]
  .filter((l) => l.sec >= 8 * 60)
  .sort((a, b) => b.sec - a.sec)
  .slice(0, 10)
  .map((l) => ({ names: l.ids.map((id) => nameOf.get(id) || 'Unknown').sort(), min: round(l.sec / 60, 0),
    pm: l.pf - l.pa, games: l.games.size }));

/* ---------- write ---------- */

const season = rate(games);
const out = {
  generatedAt: new Date().toISOString(),
  season, last5: rate(games.slice(-5)), last10: rate(games.slice(-10)),
  quarters: { us: quarterAvg('us'), them: quarterAvg('them') },
  halves, splits: splits.filter((s) => s.w + s.l > 0),
  log: games.map((g) => ({ id: g.id, date: g.date, opp: g.opp, home: g.home, win: g.win,
    pf: g.us.pts, pa: g.them.pts, net: round(100 * (g.us.pts - g.them.pts) / g.poss) })),
  players: playerRows, withWithout, lineups,
  lineupCoverage: { periodsUsed, periodsTotal },
  league, teamId: TEAM,
};

await mkdir(new URL('.', new URL(OUT, `file://${process.cwd()}/`)), { recursive: true });
await writeFile(OUT, `${JSON.stringify(out)}\n`);
console.log(`Saved insights for ${games.length} games to ${OUT}`);
console.log(`Ratings: offense ${season.ortg}, defense ${season.drtg}, net ${season.net}, pace ${season.pace}`);
console.log(`Lineups: used ${periodsUsed} of ${periodsTotal} periods. Plus/minus check matched ${pmMatched} of ${pmChecked} player lines.`);
