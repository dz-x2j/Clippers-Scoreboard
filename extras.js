// Analytics, charts and the matchup preview for Clippers Scoreboard.
// app.js passes in its shared helpers through initExtras().

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(tag, attrs = {}, ...kids) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) node.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return node;
}

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4) % 4]}`;
const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const pct = (made, att) => (att ? Math.round((100 * made) / att) : 0);

export function initExtras(ctx) {
  const { el, getJSON, SITE, TEAM_ID, state, fold, tableWrap, resultBadge, logoImg, newWindowLink, stamp, errorBox,
    fmtLong, fmtTime, fmtDate, countdown, loadStandings, selectTab, statsToggle } = ctx;

  const cache = new Map();
  async function cached(key, ms, load) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ms) return hit.value;
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    return value;
  }
  const loadInsights = () => cached('insights', 5 * 60e3, () => getJSON(`data/insights.json?t=${Math.floor(Date.now() / 300000)}`));

  /* ================= Win probability chart ================= */

  function winProbSection(game, summary) {
    const wp = summary.winprobability || [];
    const plays = summary.plays || [];
    if (wp.length < 20 || !plays.length) return null;
    const hc = summary.header?.competitions?.[0];
    const usHome = hc?.competitors?.find((c) => String(c.team?.id) === TEAM_ID)?.homeAway === 'home';
    const periodOf = new Map(plays.map((p) => [String(p.id), p.period?.number || 1]));
    const pts = wp.map((w) => ({ v: 100 * (usHome ? w.homeWinPercentage : 1 - w.homeWinPercentage), period: periodOf.get(String(w.playId)) || 1 }));

    const W = 320; const H = 150; const L = 30; const R = 6; const T = 8; const B = 20;
    const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - v / 100) * (H - T - B);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');

    const grid = [];
    for (const v of [0, 50, 100]) {
      grid.push(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 50 ? 'chart-mid' : 'chart-grid' }),
        svg('text', { x: L - 4, y: y(v) + 3.5, 'text-anchor': 'end', class: 'chart-label' }, `${v}%`));
    }
    let start = 0;
    pts.forEach((p, i) => {
      const last = i === pts.length - 1;
      if (last || pts[i + 1].period !== p.period) {
        const mid = (x(start) + x(i)) / 2;
        grid.push(svg('text', { x: mid, y: H - 5, 'text-anchor': 'middle', class: 'chart-label' }, p.period <= 4 ? `Q${p.period}` : 'OT'));
        if (!last) grid.push(svg('line', { x1: x(i), x2: x(i), y1: T, y2: H - B, class: 'chart-grid' }));
        start = i + 1;
      }
    });

    const hi = pts.reduce((a, b) => (b.v > a.v ? b : a));
    const lo = pts.reduce((a, b) => (b.v < a.v ? b : a));
    const favored = Math.round((100 * pts.filter((p) => p.v > 50).length) / pts.length);
    const q = (p) => (p.period <= 4 ? `the ${ordinal(p.period)} quarter` : 'overtime');
    const won = pts[pts.length - 1].v > 50;
    const live = game.state === 'in';
    const text = (live ? `The Clippers' win chance is ${Math.round(pts[pts.length - 1].v)}% right now. It has been as high as ${Math.round(hi.v)}% and as low as ${Math.round(lo.v)}%.`
      : won ? `The Clippers' win chance dipped as low as ${Math.round(lo.v)}% in ${q(lo)}.`
        : `The Clippers' win chance peaked at ${Math.round(hi.v)}% in ${q(hi)}.`)
      + ` They ${live ? 'have been' : 'were'} favored for ${favored}% of the game.`;

    return fold('fold-wp', 'Win probability', el('div', {},
      el('p', {}, text),
      el('div', { class: 'card chart-card' },
        svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Line chart of the Clippers' chance to win during the game. ${text}`, class: 'chart' },
          grid, svg('path', { d: line, class: 'chart-line' }))),
      el('p', { class: 'muted small' }, "This is ESPN's estimate of the Clippers' chance to win after each play. Above the dashed line means they were favored.")),
    false);
  }

  /* ================= Shot chart ================= */

  function courtLines() {
    // Feet. The hoop sits at x 25 and 41.75 from the top edge, which is half court.
    return [
      svg('rect', { x: 0, y: 0, width: 50, height: 47, class: 'court-line' }),
      svg('rect', { x: 17, y: 28, width: 16, height: 19, class: 'court-line' }),
      svg('path', { d: 'M19 28 A6 6 0 0 1 31 28', class: 'court-line' }),
      svg('path', { d: 'M3 47 V32.8 A23.75 23.75 0 0 1 47 32.8 V47', class: 'court-line' }),
      svg('path', { d: 'M21 41.75 A4 4 0 0 1 29 41.75', class: 'court-line' }),
      svg('path', { d: 'M19 0 A6 6 0 0 0 31 0', class: 'court-line' }),
      svg('line', { x1: 22, x2: 28, y1: 43, y2: 43, class: 'court-line' }),
      svg('circle', { cx: 25, cy: 41.75, r: 0.75, class: 'court-line' }),
    ];
  }

  function shotChartSection(game, summary, rerender) {
    const all = (summary.plays || []).filter((p) => p.shootingPlay && p.coordinate
      && Math.abs(p.coordinate.x) < 100 && Math.abs(p.coordinate.y) < 100 && !/free throw/i.test(p.text || ''));
    if (all.length < 10) return null;
    const hc = summary.header?.competitions?.[0];
    const teams = (hc?.competitors || []).map((c) => ({ id: String(c.team?.id), name: c.team?.displayName || 'Team' }));
    const us = teams.find((t) => t.id === TEAM_ID) || teams[0];
    const them = teams.find((t) => t !== us) || teams[1];
    const showing = state.shotTeam === 'them' ? them : us;
    const shots = all.filter((p) => String(p.team?.id) === showing.id);

    const zones = { paint: [0, 0], mid: [0, 0], three: [0, 0] };
    const marks = shots.map((p) => {
      const made = Boolean(p.scoringPlay);
      const three = p.pointsAttempted === 3 || /three point/i.test(p.text || '');
      const inPaint = p.coordinate.x >= 17 && p.coordinate.x <= 33 && p.coordinate.y <= 13.75;
      const zone = three ? 'three' : inPaint ? 'paint' : 'mid';
      zones[zone][1]++; if (made) zones[zone][0]++;
      const cx = Math.max(1, Math.min(49, p.coordinate.x));
      const cy = Math.max(1, Math.min(46, 41.75 - p.coordinate.y));
      const title = svg('title', {}, p.text || '');
      return made
        ? svg('circle', { cx, cy, r: 0.95, class: 'shot-made' }, title)
        : svg('path', { d: `M${cx - 0.8} ${cy - 0.8} l1.6 1.6 M${cx + 0.8} ${cy - 0.8} l-1.6 1.6`, class: 'shot-miss' }, title);
    });
    const made = zones.paint[0] + zones.mid[0] + zones.three[0];
    const text = `${showing.name} made ${made} of ${shots.length} shots from the field.`;
    const row = (label, [m, a]) => el('tr', {}, el('th', { scope: 'row' }, label), el('td', {}, `${m} of ${a}`), el('td', {}, a ? `${pct(m, a)}%` : '-'));
    const chip = (key, team) => el('button', { class: 'chip', type: 'button', id: `shots-${key}`,
      'aria-pressed': String((state.shotTeam || 'us') === key),
      onclick: () => { state.shotTeam = key; Promise.resolve(rerender()).then(() => document.getElementById(`shots-${key}`)?.focus()); } }, team.name);

    return fold('fold-shots', 'Shot chart', el('div', {},
      el('div', { class: 'toolbar', role: 'group', 'aria-label': 'Choose a team' }, chip('us', us), chip('them', them)),
      el('p', {}, text),
      el('div', { class: 'card chart-card' },
        svg('svg', { viewBox: '-1 -1 52 49', role: 'img', class: 'court',
          'aria-label': `Shot chart on a half court. ${text} The table below gives the breakdown by area.` }, courtLines(), marks),
        el('p', { class: 'legend small' },
          el('span', { class: 'legend-made', 'aria-hidden': 'true' }, '●'), ' Made ',
          el('span', { class: 'legend-miss', 'aria-hidden': 'true' }, '✕'), ' Missed')),
      tableWrap('Shots by area', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, `${showing.name} shots by area`),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Area'), el('th', { scope: 'col' }, 'Made'), el('th', { scope: 'col' }, 'Pct'))),
        el('tbody', {}, row('In the paint', zones.paint), row('Mid-range', zones.mid), row('Three-pointers', zones.three))))),
    false);
  }

  /* ================= Matchup preview ================= */

  async function loadPreview(next) {
    const [summary, confs, insights] = await Promise.allSettled([
      cached(`pre-${next.id}`, 10 * 60e3, () => getJSON(`${SITE}/summary?event=${next.id}`)),
      loadStandings(),
      loadInsights(),
    ]);
    const val = (r) => (r.status === 'fulfilled' ? r.value : null);
    return { summary: val(summary), confs: val(confs), insights: val(insights) };
  }

  function streak(list) {
    // list is oldest to newest, true for a win
    if (!list.length) return { n: 0, win: false };
    const last = list[list.length - 1];
    let n = 0;
    for (let i = list.length - 1; i >= 0 && list[i] === last; i--) n++;
    return { n, win: last };
  }

  function buildStorylines(next, data, games) {
    const out = [];
    const { summary, confs, insights } = data;
    const done = games.filter((g) => g.state === 'post');
    const opp = next.them.short || next.them.name;

    const overall = streak(done.map((g) => Boolean(g.us.winner)));
    if (overall.n >= 2) out.push(`The Clippers have ${overall.win ? 'won' : 'lost'} ${overall.n} straight.`);
    const where = streak(done.filter((g) => g.home === next.home).map((g) => Boolean(g.us.winner)));
    if (where.n >= 3) out.push(`They have ${where.win ? 'won' : 'dropped'} ${where.n} in a row ${next.home ? 'at home' : 'on the road'}.`);

    const theirFive = (summary?.lastFiveGames || []).find((t) => String(t.team?.id) === next.them.id)?.events || [];
    if (theirFive.length) {
      const w = theirFive.filter((e) => e.gameResult === 'W').length;
      out.push(`The ${opp} have won ${w} of their last ${theirFive.length}.`);
    }

    const last = done[done.length - 1];
    if (last && (next.date - last.date) / 86400e3 < 1.5) {
      const b2b = insights?.splits?.find((s) => /back-to-back/.test(s.label));
      out.push(`This is the second night of a back-to-back.${b2b ? ` The Clippers are ${b2b.w}-${b2b.l} in those games.` : ''}`);
    }

    if (insights?.last5 && insights?.season) {
      const diff = Math.round((insights.last5.net - insights.season.net) * 10) / 10;
      if (Math.abs(diff) >= 3) {
        out.push(`Over the last five games the Clippers' scoring margin is ${Math.abs(diff)} points per 100 possessions ${diff > 0 ? 'better' : 'worse'} than their season mark.`);
      }
    }

    const league = insights?.league || {};
    const labels = { ortg: 'offense', drtg: 'defense', efg: 'shooting efficiency', threePct: 'three-point shooting', tov: 'taking care of the ball', pace: 'pace' };
    const best = (id) => Object.entries(league[id]?.ranks || {}).filter(([k]) => labels[k]).sort((a, b) => a[1] - b[1])[0];
    const ours = best(TEAM_ID);
    const theirs = best(next.them.id);
    if (ours && ours[1] <= 10) out.push(`The Clippers rank ${ordinal(ours[1])} in the league in ${labels[ours[0]]}.`);
    if (theirs && theirs[1] <= 10) out.push(`The ${opp} rank ${ordinal(theirs[1])} in ${labels[theirs[0]]}.`);

    const hurt = (summary?.injuries || []).find((t) => String(t.team?.id) === TEAM_ID)?.injuries || [];
    const outNow = hurt.filter((i) => /out/i.test(i.status || ''));
    if (outNow.length) {
      const minutes = new Map((insights?.players || []).map((p) => [p.name, p.season.totalMin]));
      const names = outNow.map((i) => i.athlete?.displayName).filter(Boolean).sort((a, b) => (minutes.get(b) || 0) - (minutes.get(a) || 0));
      out.push(`${outNow.length} Clipper${outNow.length === 1 ? ' is' : 's are'} listed as out, including ${names[0]}.`);
    }
    return out;
  }

  function stakesText(next, confs) {
    if (!confs) return null;
    const find = (id) => { for (const c of confs) { const r = c.rows.find((x) => x.id === id); if (r) return { r, c }; } return null; };
    const us = find(TEAM_ID);
    if (!us) return null;
    const gap = (seed) => {
      const t = us.c.rows.find((x) => x.seed === seed);
      return t ? ((Number(t.w) - Number(us.r.w)) + (Number(us.r.l) - Number(t.l))) / 2 : null;
    };
    const conf = us.c.name;
    let line = `The Clippers are ${us.r.w}-${us.r.l} and sit ${ordinal(us.r.seed)} in the ${conf}.`;
    if (us.r.seed <= 6) line += ' They hold a guaranteed playoff spot right now.';
    else if (us.r.seed <= 10) line += ` They hold a play-in spot and are ${gap(6)} games behind 6th place.`;
    else line += ` They are ${gap(10)} games behind 10th place, the last play-in spot.`;
    const them = find(next.them.id);
    if (them) line += ` The ${next.them.short || next.them.name} are ${them.r.w}-${them.r.l}, ${ordinal(them.r.seed)} in the ${them.c.name}.`;
    return line;
  }

  function matchupPreview(next, data, games) {
    const { summary, confs, insights } = data || {};
    const opp = next.them.short || next.them.name;
    const card = el('section', { class: 'card preview', 'aria-labelledby': 'preview-heading' },
      el('h3', { id: 'preview-heading' }, 'Matchup preview'),
      el('p', { class: 'preview-title' }, el('span', { class: 'team-cell' }, logoImg(next.them, 28),
        el('strong', {}, `${next.home ? 'vs' : 'at'} ${next.them.name}`))),
      el('p', {}, `${fmtLong.format(next.date)} at ${next.timeValid ? fmtTime.format(next.date) : 'a time to be announced'}`,
        el('br'), el('span', { class: 'muted' }, [next.venue, next.city].filter(Boolean).join(', '))),
      next.timeValid ? el('p', { class: 'countdown', role: 'timer' }, `Tip-off in ${countdown(next.date)}`) : null,
      el('p', {}, el('strong', {}, 'Watch on '), next.broadcasts.length ? next.broadcasts.map((b) => b.name).join(', ') : 'Channel to be announced'));

    if (!summary) {
      card.append(el('div', { class: 'btn-row' },
        el('button', { class: 'btn', type: 'button', onclick: () => selectTab('watch') }, 'How to watch and tickets')));
      return card;
    }

    // Win chance from ESPN's predictor
    const pred = summary.predictor;
    const mine = pred && [pred.homeTeam, pred.awayTeam].find((t) => String(t?.id) === TEAM_ID);
    if (mine?.gameProjection) {
      const chance = Math.round(parseFloat(mine.gameProjection));
      card.append(el('h4', {}, 'Win chance'),
        el('div', { class: 'meter', role: 'img', 'aria-label': `Clippers ${chance}%, ${opp} ${100 - chance}%` },
          el('span', { class: 'meter-us', style: `width:${Math.max(8, Math.min(92, chance))}%` }, `LAC ${chance}%`),
          el('span', { class: 'meter-them' }, `${next.them.abbr} ${100 - chance}%`)),
        el('p', { class: 'muted small' }, "From ESPN's matchup predictor."));
    }

    const stories = buildStorylines(next, data, games);
    if (stories.length) card.append(el('h4', {}, 'Storylines'), el('ul', { class: 'stories' }, stories.map((s) => el('li', {}, s))));

    const stakes = stakesText(next, confs);
    if (stakes) card.append(el('h4', {}, "What's at stake"), el('p', {}, stakes));

    // Season series
    const series = (summary.seasonseries || []).find((s) => s.type === 'season') || summary.seasonseries?.[0];
    if (series) {
      const played = (series.events || []).filter((e) => e.statusType?.completed);
      let line;
      if (!played.length) line = `This is the first of ${series.totalCompetitions} meetings this season.`;
      else {
        const wins = played.filter((e) => e.competitors.find((c) => String(c.team?.id) === TEAM_ID)?.winner).length;
        const losses = played.length - wins;
        line = wins === losses ? `The season series is tied ${wins}-${losses}.`
          : wins > losses ? `The Clippers lead the season series ${wins}-${losses}.`
            : `The ${opp} lead the season series ${losses}-${wins}.`;
      }
      card.append(el('h4', {}, 'Season series'), el('p', {}, line));
      if (played.length) {
        card.append(el('ul', { class: 'series-list' }, played.map((e) => {
          const us = e.competitors.find((c) => String(c.team?.id) === TEAM_ID);
          const them = e.competitors.find((c) => c !== us);
          return el('li', {}, resultBadge(Boolean(us?.winner)),
            el('span', {}, `${us?.score}-${them?.score}`),
            el('span', { class: 'muted' }, `${fmtDate.format(new Date(e.date))}, ${us?.homeAway === 'home' ? 'at home' : 'on the road'}`));
        })));
      }
    }

    // Recent form
    const form = (summary.lastFiveGames || []).map((t) => ({
      id: String(t.team?.id), name: t.team?.displayName,
      games: [...(t.events || [])].sort((a, b) => new Date(a.gameDate) - new Date(b.gameDate)),
    })).sort((a, b) => Number(b.id === TEAM_ID) - Number(a.id === TEAM_ID));
    if (form.length) {
      card.append(el('h4', {}, 'Last five games'),
        el('dl', { class: 'form-list' }, form.map((t) => [
          el('dt', {}, t.name),
          el('dd', {}, t.games.map((e) => resultBadge(e.gameResult === 'W')),
            el('span', { class: 'sr-only' }, `, ${t.games.filter((e) => e.gameResult === 'W').length} wins in the last ${t.games.length}`)),
        ])),
        el('p', { class: 'muted small' }, 'Oldest on the left, most recent on the right.'));
    }

    // Tale of the tape
    const L = insights?.league;
    const a = L?.[TEAM_ID]; const b = L?.[next.them.id];
    if (a && b) {
      const rows = [['Offense rating', 'ortg'], ['Defense rating', 'drtg'], ['Net rating', 'net'], ['Pace', 'pace'],
        ['Shooting efficiency', 'efg'], ['3-point %', 'threePct'], ['Turnover rate', 'tov']];
      const cell = (t, k) => el('td', {}, k === 'net' ? signed(t[k]) : t[k], el('span', { class: 'muted small' }, ` ${ordinal(t.ranks[k])}`));
      card.append(fold('fold-tape', 'Tale of the tape', el('div', {},
        tableWrap('Tale of the tape', el('table', { class: 'tight' },
          el('caption', { class: 'sr-only' }, 'Team comparison with league rank'),
          el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Stat'), el('th', { scope: 'col' }, a.abbr), el('th', { scope: 'col' }, b.abbr))),
          el('tbody', {}, rows.map(([label, k]) => el('tr', {}, el('th', { scope: 'row' }, label), cell(a, k), cell(b, k)))))),
        el('p', { class: 'muted small' }, 'The small number is the league rank out of 30. Ratings are points per 100 possessions.')), false));
    }

    // Players to watch
    const leaders = (summary.leaders || []).map((t) => ({
      id: String(t.team?.id), name: t.team?.displayName,
      items: (t.leaders || []).map((c) => ({ cat: c.displayName, who: c.leaders?.[0]?.athlete?.displayName, val: c.leaders?.[0]?.displayValue })).filter((x) => x.who),
    })).filter((t) => t.items.length).sort((x, y) => Number(y.id === TEAM_ID) - Number(x.id === TEAM_ID));
    if (leaders.length) {
      card.append(fold('fold-leaders', 'Players to watch', el('div', {}, leaders.map((t) => [
        el('h4', {}, t.name),
        el('dl', { class: 'stream-list' }, t.items.map((i) => [el('dt', {}, i.who), el('dd', {}, `${i.val} ${i.cat.toLowerCase()}`)])),
      ])), false));
    }

    // Who's out
    const hurt = (summary.injuries || []).map((t) => ({ id: String(t.team?.id), name: t.team?.displayName, list: t.injuries || [] }))
      .sort((x, y) => Number(y.id === TEAM_ID) - Number(x.id === TEAM_ID));
    if (hurt.some((t) => t.list.length)) {
      card.append(fold('fold-hurt', "Who's out", el('div', {}, hurt.map((t) => [
        el('h4', {}, t.name),
        t.list.length ? el('dl', { class: 'stream-list' }, t.list.map((i) => [
          el('dt', {}, i.athlete?.displayName || 'Player'),
          el('dd', {}, [i.status, i.details?.type].filter(Boolean).join(', ')),
        ])) : el('p', {}, 'No injuries listed.'),
      ])), false));
    }

    const article = summary.article?.links?.web?.href;
    card.append(el('div', { class: 'btn-row preview-actions' },
      el('button', { class: 'btn', type: 'button', onclick: () => selectTab('watch') }, 'How to watch and tickets'),
      article ? newWindowLink(article.replace(/^http:/, 'https:'), "Read ESPN's preview", 'btn') : null));
    return card;
  }

  /* ================= Insights tab ================= */

  function tile(label, value, note, help) {
    return el('div', { class: 'tile' },
      el('p', { class: 'tile-label' }, label),
      el('p', { class: 'tile-value' }, value),
      note ? el('p', { class: 'tile-note' }, note) : null,
      el('p', { class: 'muted small' }, help));
  }

  function marginChart(log) {
    const W = 320; const H = 130; const L = 26; const R = 4; const T = 8; const B = 8;
    const max = Math.max(10, ...log.map((g) => Math.abs(g.pf - g.pa)));
    const zero = T + (H - T - B) / 2;
    const scale = (H - T - B) / 2 / max;
    const step = (W - L - R) / log.length;
    const bars = log.map((g, i) => {
      const m = g.pf - g.pa;
      const h = Math.max(1.5, Math.abs(m) * scale);
      return svg('rect', { x: L + i * step + step * 0.15, width: step * 0.7, y: m > 0 ? zero - h : zero, height: h,
        class: m > 0 ? 'bar-win' : 'bar-loss' },
      svg('title', {}, `${g.home ? 'vs' : 'at'} ${g.opp}: ${g.win ? 'won' : 'lost'} ${g.pf}-${g.pa}`));
    });
    const wins = log.filter((g) => g.win).length;
    return svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart',
      'aria-label': `Bar chart of the point margin in each of ${log.length} games, oldest first. ${wins} wins and ${log.length - wins} losses.` },
    svg('text', { x: L - 4, y: T + 4, 'text-anchor': 'end', class: 'chart-label' }, `+${max}`),
    svg('text', { x: L - 4, y: H - B, 'text-anchor': 'end', class: 'chart-label' }, `-${max}`),
    svg('line', { x1: L, x2: W - R, y1: zero, y2: zero, class: 'chart-mid' }), bars);
  }

  function trendCell(now, base, lowerIsBetter) {
    const d = Math.round((now - base) * 10) / 10;
    if (Math.abs(d) < 0.05) return el('td', {}, `${now}`);
    const good = lowerIsBetter ? d < 0 : d > 0;
    return el('td', {}, `${now} `, el('span', { class: good ? 'trend-up' : 'trend-down' },
      el('span', { 'aria-hidden': 'true' }, d > 0 ? '▲' : '▼'), el('span', { class: 'sr-only' }, d > 0 ? 'up' : 'down')));
  }

  async function renderInsights() {
    const body = document.getElementById('insights-body');
    let d;
    try {
      d = await loadInsights();
    } catch (err) {
      console.error(err);
      body.replaceChildren(el('p', { class: 'empty' }, 'Insights are being prepared. Please check back in a few minutes.'),
        el('button', { class: 'btn', type: 'button', onclick: () => { cache.delete('insights'); renderInsights(); } }, 'Try again'));
      return;
    }
    const s = d.season;
    const lg = d.league?.[d.teamId];
    const rank = (k) => (lg?.ranks?.[k] ? `${ordinal(lg.ranks[k])} of 30` : null);
    const out = [];

    out.push(el('p', {}, `Deeper numbers from all ${s.games} games this season. Each one comes with a short explanation.`));

    out.push(el('h3', {}, 'Team ratings'), el('div', { class: 'tiles' },
      tile('Offense', s.ortg, rank('ortg'), 'Points scored per 100 possessions. Higher is better.'),
      tile('Defense', s.drtg, rank('drtg'), 'Points allowed per 100 possessions. Lower is better.'),
      tile('Net rating', signed(s.net), rank('net'), 'Offense minus defense. Above zero means outscoring opponents.'),
      tile('Pace', s.pace, rank('pace'), 'Possessions per game. Higher means a faster style.')));

    const factor = (label, key, rkey, help, lowerBetter) => el('tr', {},
      el('th', { scope: 'row' }, label, el('span', { class: 'help' }, help)),
      el('td', {}, `${s.offense[key]}%`, rkey && lg?.ranks?.[rkey] ? el('span', { class: 'muted small' }, ` ${ordinal(lg.ranks[rkey])}`) : null),
      el('td', {}, `${s.defense[key]}%`),
      el('td', {}, (lowerBetter ? s.offense[key] < s.defense[key] : s.offense[key] > s.defense[key])
        ? el('span', { class: 'trend-up' }, 'Edge') : el('span', { class: 'trend-down' }, 'Behind')));
    out.push(el('h3', {}, 'The four factors'),
      el('p', {}, 'These four areas explain most wins and losses.'),
      tableWrap('The four factors', el('table', { class: 'tight factors' },
        el('caption', { class: 'sr-only' }, 'The four factors for the Clippers and their opponents'),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Factor'), el('th', { scope: 'col' }, 'LAC'), el('th', { scope: 'col' }, 'Opp'), el('th', { scope: 'col' }, 'Result'))),
        el('tbody', {},
          factor('Shooting', 'efg', 'efg', 'Field goal % with extra credit for threes.'),
          factor('Turnovers', 'tov', 'tov', 'Share of possessions lost. Lower is better.', true),
          factor('Offensive boards', 'oreb', null, 'Share of own misses rebounded.'),
          factor('Free throws', 'ftr', 'ftr', 'Free throws made per 100 shot attempts.')))),
      el('p', { class: 'muted small' }, 'The small number is the league rank out of 30.'));

    const trendRow = (label, key, lower) => el('tr', {}, el('th', { scope: 'row' }, label),
      el('td', {}, key === 'net' ? signed(s[key]) : s[key]), trendCell(d.last10[key], s[key], lower), trendCell(d.last5[key], s[key], lower));
    out.push(el('h3', {}, 'Trends'),
      tableWrap('Trends', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, 'Season numbers compared with the last 10 and last 5 games'),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Rating'), el('th', { scope: 'col' }, 'Season'), el('th', { scope: 'col' }, 'Last 10'), el('th', { scope: 'col' }, 'Last 5'))),
        el('tbody', {}, trendRow('Offense', 'ortg'), trendRow('Defense', 'drtg', true), trendRow('Net', 'net'), trendRow('Pace', 'pace')))),
      el('p', { class: 'muted small' }, 'An up arrow means higher than the season number. Green is better, red is worse.'),
      el('h4', {}, 'Point margin, game by game'),
      el('div', { class: 'card chart-card' }, marginChart(d.log)),
      el('p', { class: 'muted small' }, 'Bars above the line are wins. Bars below are losses. Oldest games are on the left.'));

    const q = d.quarters;
    const diffs = q.us.map((v, i) => Math.round((v - q.them[i]) * 10) / 10);
    const bestQ = diffs.indexOf(Math.max(...diffs)); const worstQ = diffs.indexOf(Math.min(...diffs));
    out.push(el('h3', {}, 'Scoring by quarter'),
      tableWrap('Scoring by quarter', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, 'Average points by quarter'),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Team'), ['Q1', 'Q2', 'Q3', 'Q4'].map((h) => el('th', { scope: 'col' }, h)))),
        el('tbody', {},
          el('tr', {}, el('th', { scope: 'row' }, 'Clippers'), q.us.map((v) => el('td', {}, v))),
          el('tr', {}, el('th', { scope: 'row' }, 'Opponents'), q.them.map((v) => el('td', {}, v))),
          el('tr', { class: 'total-row' }, el('th', { scope: 'row' }, 'Margin'), diffs.map((v) => el('td', {}, signed(v))))))),
      el('p', {}, `The ${ordinal(bestQ + 1)} quarter is their best and the ${ordinal(worstQ + 1)} is their worst. `
        + `On average they are ${signed(d.halves.first)} in first halves and ${signed(d.halves.second)} in second halves, which hints at how halftime adjustments go.`));

    out.push(el('h3', {}, 'Situations'),
      tableWrap('Record by situation', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, 'Record by situation'),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Situation'), el('th', { scope: 'col' }, 'W'), el('th', { scope: 'col' }, 'L'))),
        el('tbody', {}, d.splits.map((x) => el('tr', {}, el('th', { scope: 'row' }, x.label), el('td', {}, x.w), el('td', {}, x.l)))))));

    const players = d.players.filter((p) => p.season.gp >= 3);
    out.push(el('h3', {}, 'Player efficiency'),
      el('div', { class: 'toolbar' },
        el('p', { class: 'muted small' }, 'Sorted by total minutes played.'),
        el('span', { class: 'spacer' }), statsToggle('toggle-insights', () => renderInsights())),
      tableWrap('Player efficiency', el('table', { class: 'tight' },
        el('caption', { class: 'sr-only' }, 'Player efficiency numbers'),
        el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Player'),
          el('th', { scope: 'col' }, el('abbr', { title: 'Points per game' }, 'PTS')),
          el('th', { scope: 'col' }, el('abbr', { title: 'Points per game over the last five games' }, 'L5')),
          el('th', { scope: 'col' }, el('abbr', { title: 'True shooting percentage' }, 'TS%')),
          el('th', { scope: 'col' }, el('abbr', { title: 'Usage rate' }, 'USG')),
          state.fullStats ? [el('th', { scope: 'col' }, el('abbr', { title: 'Plus/minus per game' }, '+/-')),
            el('th', { scope: 'col' }, el('abbr', { title: 'Minutes per game' }, 'MIN')),
            el('th', { scope: 'col' }, el('abbr', { title: 'Games played' }, 'GP'))] : null)),
        el('tbody', {}, players.map((p) => el('tr', {},
          el('th', { scope: 'row' }, p.name),
          el('td', {}, p.season.pts), trendCell(p.last5.pts, p.season.pts),
          el('td', {}, p.season.ts ?? '-'), el('td', {}, p.season.usg ?? '-'),
          state.fullStats ? [el('td', {}, signed(p.season.pm)), el('td', {}, p.season.min), el('td', {}, p.season.gp)] : null)))), 'sticky-col'),
      el('ul', { class: 'glossary small' },
        el('li', {}, el('strong', {}, 'L5'), ' is points per game over the last five games, with an arrow against the season average.'),
        el('li', {}, el('strong', {}, 'TS%'), ' is true shooting. It counts twos, threes and free throws in one number. Around 57 is average.'),
        el('li', {}, el('strong', {}, 'USG'), ' is usage. It is the share of team plays a player finishes while on the floor. 20 is an even share.')));

    if (d.withWithout?.length) {
      out.push(el('h3', {}, 'With and without'),
        el('p', {}, 'How the team has done when a key player played and when he sat out.'),
        tableWrap('With and without', el('table', { class: 'tight' },
          el('caption', { class: 'sr-only' }, 'Team record with and without key players'),
          el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Player'), el('th', { scope: 'col' }, 'Played'), el('th', { scope: 'col' }, 'Sat out'))),
          el('tbody', {}, d.withWithout.map((x) => el('tr', {}, el('th', { scope: 'row' }, x.name),
            el('td', {}, `${x.played.w}-${x.played.l}`, el('span', { class: 'muted small' }, ` ${signed(x.played.margin)}`)),
            el('td', {}, `${x.missed.w}-${x.missed.l}`, el('span', { class: 'muted small' }, ` ${signed(x.missed.margin)}`))))))),
        el('p', { class: 'muted small' }, 'The small number is the average point margin in those games. A few games is a small sample, so read these with care.'));
    }

    if (d.lineups?.length) {
      const lastName = (n) => n.split(' ').slice(1).join(' ') || n;
      out.push(el('h3', {}, 'Most-used lineups'),
        el('p', {}, 'The five-player groups that have shared the floor the most.'),
        el('ol', { class: 'lineups' }, d.lineups.map((l) => el('li', { class: 'card' },
          el('p', { class: 'lineup-names' }, l.names.map(lastName).join(', ')),
          el('p', {}, el('strong', {}, `${l.min} minutes`), ` across ${l.games} game${l.games === 1 ? '' : 's'}. `,
            el('span', { class: l.pm >= 0 ? 'trend-up' : 'trend-down' }, `${signed(l.pm)} ${Math.abs(l.pm) === 1 ? 'point' : 'points'}`), ' while on the floor.')))),
        el('p', { class: 'muted small' }, 'Lineups are worked out from play-by-play substitutions, so treat them as close estimates.'));
    }

    out.push(el('p', { class: 'muted small' }, `Numbers last calculated ${fmtDate.format(new Date(d.generatedAt))} at ${fmtTime.format(new Date(d.generatedAt))}. Ratings use standard estimates of possessions, so they can differ slightly from NBA.com.`));
    body.replaceChildren(...out);
  }

  return { winProbSection, shotChartSection, loadPreview, matchupPreview, renderInsights };
}
