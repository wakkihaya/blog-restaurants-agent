// Featured-restaurant outreach list: every place in every published guide, with the link to its
// spot in the guide and a "Featured on Local Eatery" badge snippet. A place that shares or links
// the guide sends readers and a backlink, the two things a new food site lacks most.
//
//   npm run outreach                         # reads the live site's search index -> outreach/featured.csv
//   npm run outreach -- --city "New York"    # one city
//
// It only writes a file. Nothing is sent: contacting places is done by hand.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord } from './types.js';

export const BADGE_PATH = '/assets/featured-badge.svg';

export interface OutreachRow {
  place: string;
  category: string;
  address: string;
  city: string;
  district: string;
  guideTitle: string;
  placeUrl: string;
  updatedAt: string;
}

const text = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ').trim().slice(0, max) : '');
const sameSite = (url: string, site: string): boolean => {
  try { return new URL(url).origin === new URL(site).origin; } catch { return false; }
};

/** The site's search-index.json -> one row per featured place. Untrusted input: odd entries are dropped. */
export function outreachRows(index: unknown, siteUrl: string, city?: string): OutreachRow[] {
  const guides = isRecord(index) && Array.isArray(index.guides) ? index.guides : [];
  return guides.flatMap((g): OutreachRow[] => {
    if (!isRecord(g) || !Array.isArray(g.places)) return [];
    const url = text(g.url, 300);
    if (!sameSite(url, siteUrl)) return [];
    if (city && text(g.city).toLowerCase() !== city.toLowerCase()) return [];
    return g.places.flatMap((p): OutreachRow[] => {
      if (!isRecord(p) || !text(p.name)) return [];
      const anchor = text(p.anchor, 120);
      return [{
        place: text(p.name), category: text(p.category), address: text(p.address), city: text(g.city), district: text(g.district),
        guideTitle: text(g.title), placeUrl: `${url}${anchor.startsWith('#') ? anchor : ''}`, updatedAt: text(g.updatedAt, 10),
      }];
    });
  });
}

/** HTML a place can paste on its site: the badge, linking to its spot in the guide. */
const escapeHtml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const badgeSnippet = (siteUrl: string, row: Pick<OutreachRow, 'placeUrl' | 'guideTitle'>): string =>
  `<a href="${escapeHtml(new URL(row.placeUrl).href)}"><img src="${escapeHtml(new URL(BADGE_PATH, siteUrl).href)}" alt="Featured in ${escapeHtml(row.guideTitle)} on Local Eatery" width="180" height="60"></a>`;

/** A short note to send by hand (Instagram DM or the place's contact form). */
export const message = (row: OutreachRow): string =>
  `Hi ${row.place} team! We featured you in "${row.guideTitle}" on Local Eatery: ${row.placeUrl} . Feel free to share it, and if you'd like, there's a "Featured on Local Eatery" badge you can add to your site.`;

const csvCell = (v: string): string => {
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v; // keep spreadsheets from running cells as formulas
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(rows: readonly OutreachRow[], siteUrl: string): string {
  const header = ['place', 'category', 'address', 'city', 'district', 'guide', 'link', 'updated', 'message', 'badge_html'];
  const lines = rows.map((r) => [r.place, r.category, r.address, r.city, r.district, r.guideTitle, r.placeUrl, r.updatedAt, message(r), badgeSnippet(siteUrl, r)].map(csvCell).join(','));
  return `${[header.join(','), ...lines].join('\n')}\n`;
}

export interface OutreachArgs { site: string; city?: string; out: string }

export function parseArgs(argv: readonly string[], defaultSite: string): OutreachArgs {
  const flag = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const site = flag('--site') ?? defaultSite;
  if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(site)) throw new Error(`--site must be an https origin, got "${site}"`);
  return { site, city: flag('--city'), out: flag('--out') ?? 'outreach/featured.csv' };
}

async function main(): Promise<void> {
  const { url } = (await import('../site.config.json', { with: { type: 'json' } })).default as { url: string };
  const args = parseArgs(process.argv.slice(2), url);
  const res = await fetch(new URL('/search-index.json', args.site));
  if (!res.ok) throw new Error(`search index: HTTP ${res.status}`);
  const rows = outreachRows(await res.json(), args.site, args.city);
  const out = fileURLToPath(new URL(`../${args.out}`, import.meta.url));
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, toCsv(rows, args.site));
  console.log(`${rows.length} featured places -> ${args.out}. Nothing was sent; reach out by hand.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
