// Machine-readable outputs: sitemap, robots, llms.txt (https://llmstxt.org), llms-full.txt, RSS.
import type { BuiltArticle, SiteConfig, Taxonomy } from '../types/content.js';
import { esc } from '../lib/util.js';

export interface PageEntry { path: string; lastmod: string; noindex?: boolean }

const abs = (site: SiteConfig, path: string): string => new URL(path, site.url).href;

export function sitemap(site: SiteConfig, pages: PageEntry[]): string {
  const urls = pages.filter((p) => !p.noindex).map((p) => `  <url><loc>${abs(site, p.path)}</loc><lastmod>${p.lastmod}</lastmod></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export const robots = (site: SiteConfig): string =>
  `User-agent: *\nAllow: /\nDisallow: /api/\n\n# Answer engines are welcome to read and cite these guides.\nUser-agent: GPTBot\nAllow: /\nUser-agent: ClaudeBot\nAllow: /\nUser-agent: PerplexityBot\nAllow: /\nUser-agent: Google-Extended\nAllow: /\n\nSitemap: ${abs(site, '/sitemap.xml')}\n`;

export function llmsTxt(site: SiteConfig, articles: BuiltArticle[], taxonomy: Taxonomy): string {
  const guides = articles.map((a) => `- [${a.title}](${abs(site, `/guides/${a.slug}/`)}): ${a.quickAnswer}`);
  const situations = taxonomy.scenarios.map((s) => `- [${s.label}](${abs(site, `/scenario/${s.slug}/`)})`);
  return [
    `# ${site.name}`, '', `> ${site.description}`, '',
    'Each guide covers one neighbourhood and one situation, ranks places using Google Maps ratings, review volume and situation-specific signals, and starts with a one-paragraph answer.', '',
    '## Guides', ...guides, '', '## Situations', ...situations, '', '## Optional',
    `- [Search all guides](${abs(site, '/guides/')})`,
    `- [Cities and neighbourhoods](${abs(site, '/cities/')})`,
    `- [Machine-readable index of guides and places](${abs(site, '/search-index.json')})`,
    `- [Methodology](${abs(site, '/about/')})`,
    `- [Full text of all guides](${abs(site, '/llms-full.txt')})`, '',
  ].join('\n');
}

export function llmsFull(site: SiteConfig, articles: BuiltArticle[], taxonomy: Taxonomy): string {
  return articles.map((a) => {
    const city = taxonomy.districts.find((x) => x.slug === a.district)?.city ?? '';
    const places = a.places.map((p, i) => [
      `### ${i + 1}. ${p.name}`, `- Type: ${p.category}`, `- Google rating: ${p.rating} (${p.reviewCount} reviews)`,
      `- Price: ${p.priceLevel}`, `- Address: ${p.address}, ${city}`, `- Hours: ${p.hours}`, `- Best for: ${p.bestFor}`, '', p.whyItFits.join('\n\n'),
    ].join('\n')).join('\n\n');
    const faq = a.faq.map((f) => `**${f.q}**\n${f.a}`).join('\n\n');
    return `# ${a.title}\nURL: ${abs(site, `/guides/${a.slug}/`)}\nUpdated: ${a.updatedAt}\n\n${a.quickAnswer}\n\n${places}\n\n## FAQ\n${faq}`;
  }).join('\n\n---\n\n');
}

export function rss(site: SiteConfig, articles: BuiltArticle[]): string {
  const items = articles.map((a) => {
    const url = abs(site, `/guides/${a.slug}/`);
    return `<item><title>${esc(a.title)}</title><link>${url}</link><guid>${url}</guid><pubDate>${new Date(a.publishedAt).toUTCString()}</pubDate><description>${esc(a.description)}</description></item>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(site.name)}</title><link>${site.url}</link><description>${esc(site.description)}</description>${items}</channel></rss>`;
}
