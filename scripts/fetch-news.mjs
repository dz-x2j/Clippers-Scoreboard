// Gathers recent Clippers headlines and writes them to data/news.json.
// Runs on a schedule in GitHub Actions. Needs Node 20 or newer and no packages.

import { mkdir, writeFile } from 'node:fs/promises';

const OUT = process.argv[2] || 'data/news.json';
const MAX_AGE_DAYS = 14;
const PER_SOURCE = 20; // keeps one busy outlet from crowding out the others

const QUERIES = [
  '"Clippers" site:espn.com',
  '"Clippers" site:bleacherreport.com',
  '"Clippers" site:si.com',
  '"Clippers" site:nba.com',
  '"LA Clippers" OR "Los Angeles Clippers"',
];

const decode = (s) => s
  .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .trim();

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};

async function fromGoogleNews(query) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${MAX_AGE_DAYS}d`)}&hl=en-US&gl=US&ceid=US:en`;
  const res = await fetch(url, { headers: { 'User-Agent': 'clippers-scoreboard-news/1.0' } });
  if (!res.ok) throw new Error(`Google News returned ${res.status} for ${query}`);
  const xml = await res.text();
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const source = tag(item, 'source');
    let title = tag(item, 'title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    return { title, url: tag(item, 'link'), source: source || 'News', published: new Date(tag(item, 'pubDate')).toISOString() };
  });
}

async function fromEspn() {
  const res = await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/news?team=12&limit=30');
  if (!res.ok) throw new Error(`ESPN returned ${res.status}`);
  const data = await res.json();
  return (data.articles || [])
    .filter((a) => a.headline && a.links?.web?.href)
    .map((a) => ({
      title: a.headline,
      url: a.links.web.href.replace(/^http:/, 'https:'),
      source: 'ESPN',
      published: new Date(a.published).toISOString(),
      summary: a.description || '',
    }));
}

const results = await Promise.allSettled([fromEspn(), ...QUERIES.map(fromGoogleNews)]);
for (const r of results) if (r.status === 'rejected') console.warn(`Skipped a source: ${r.reason.message}`);

const cutoff = Date.now() - MAX_AGE_DAYS * 86400e3;
const seen = new Set();
const fresh = (a) => a.title && /^https:\/\//.test(a.url) && a.source !== 'X'
  && /clippers/i.test(a.title + (a.summary || ''))
  && new Date(a.published).getTime() >= cutoff;
const articles = results
  .flatMap((r) => (r.status === 'fulfilled'
    ? r.value.filter(fresh).sort((a, b) => new Date(b.published) - new Date(a.published)).slice(0, PER_SOURCE)
    : []))
  .sort((a, b) => new Date(b.published) - new Date(a.published))
  .filter((a) => {
    const key = a.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

if (!articles.length) {
  console.error('No articles were found. The existing file was left alone.');
  process.exit(1);
}

await mkdir(new URL('.', new URL(OUT, `file://${process.cwd()}/`)), { recursive: true });
await writeFile(OUT, `${JSON.stringify({ generatedAt: new Date().toISOString(), articles }, null, 1)}\n`);

const counts = {};
for (const a of articles) counts[a.source] = (counts[a.source] || 0) + 1;
console.log(`Saved ${articles.length} articles to ${OUT}`);
console.log(Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([s, n]) => `${s}: ${n}`).join(', '));
