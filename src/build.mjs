// Static site build: content/*.json -> dist/ (HTML, sitemap, robots, llms.txt, RSS).
import { readFile, writeFile, mkdir, readdir, rm, copyFile } from 'node:fs/promises';
import { dirname, join as pjoin } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { layout } from './templates/layout.mjs';
import { homePage } from './templates/home.mjs';
import { articlePage } from './templates/article.mjs';
import { hubPage, districtsIndex, aboutPage, cityPage } from './templates/hub.mjs';
import { guidesIndexPage } from './templates/search.mjs';
import { citiesFrom, searchIndex } from './lib/places.mjs';
import { articleLd, collectionLd, websiteLd } from './lib/schema.mjs';
import { validateArticle } from './lib/validate.mjs';
import { esc, img } from './lib/util.mjs';

const ROOT = pjoin(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (p) => JSON.parse(await readFile(pjoin(ROOT, p), 'utf8'));

async function loadArticles(taxonomy) {
  const dir = pjoin(ROOT, 'content/articles');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  const articles = await Promise.all(files.map(async (f) => {
    const a = JSON.parse(await readFile(pjoin(dir, f), 'utf8'));
    const errors = validateArticle(a, taxonomy);
    if (errors.length) throw new Error(`Invalid article ${f}:\n  - ${errors.join('\n  - ')}`);
    return { ...a, heroImageUrl: img(a.heroImage, 1200, 630) };
  }));
  return articles.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

async function loadQueue(articles) {
  const topics = await readJson('pipeline/topics.json');
  const published = new Set(articles.map((a) => `${a.district}:${a.scenario}`));
  return topics.queue
    .filter((t) => !published.has(`${t.district}:${t.scenario}`))
    .slice(0, 4)
    .map((t, i) => ({ week: `wk +${i + 1}`, title: t.workingTitle, status: i === 0 ? 'searching' : 'queued' }));
}

const relatedFor = (article, all) =>
  all.filter((a) => a.slug !== article.slug)
    .sort((a, b) => Number(b.district === article.district || b.scenario === article.scenario) - Number(a.district === article.district || a.scenario === article.scenario))
    .slice(0, 2);

function sitemap(site, pages) {
  const urls = pages.map((p) => `  <url><loc>${new URL(p.path, site.url).href}</loc><lastmod>${p.lastmod}</lastmod></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

const robots = (site) => `User-agent: *\nAllow: /\n\n# Answer engines are welcome to read and cite these guides.\nUser-agent: GPTBot\nAllow: /\nUser-agent: ClaudeBot\nAllow: /\nUser-agent: PerplexityBot\nAllow: /\nUser-agent: Google-Extended\nAllow: /\n\nSitemap: ${new URL('/sitemap.xml', site.url).href}\n`;

// llms.txt: a plain-text map for LLM crawlers (https://llmstxt.org).
function llmsTxt(site, articles, taxonomy) {
  const lines = articles.map((a) => `- [${a.title}](${new URL(`/guides/${a.slug}/`, site.url).href}): ${a.quickAnswer}`);
  return `# ${site.name}\n\n> ${site.description}\n\nEach guide covers one district and one situation, ranks 5 places using Google Maps ratings, review volume and situation-specific signals, and starts with a one-paragraph answer.\n\n## Guides\n${lines.join('\n')}\n\n## Situations\n${taxonomy.scenarios.map((s) => `- [${s.label}](${new URL(`/scenario/${s.slug}/`, site.url).href})`).join('\n')}\n\n## Optional\n- [Search all guides](${new URL('/guides/', site.url).href})\n- [Machine-readable index of guides and places](${new URL('/search-index.json', site.url).href})\n- [Methodology](${new URL('/about/', site.url).href})\n- [Full text of all guides](${new URL('/llms-full.txt', site.url).href})\n`;
}

function llmsFull(site, articles, taxonomy) {
  return articles.map((a) => {
    const d = taxonomy.districts.find((x) => x.slug === a.district);
    const places = a.places.map((p, i) => `### ${i + 1}. ${p.name}\n- Type: ${p.category}\n- Google rating: ${p.rating} (${p.reviewCount} reviews)\n- Price: ${p.priceLevel}\n- Address: ${p.address}, ${d.city}\n- Hours: ${p.hours}\n- Best for: ${p.bestFor}\n\n${p.whyItFits.join('\n\n')}`).join('\n\n');
    const faq = a.faq.map((f) => `**${f.q}**\n${f.a}`).join('\n\n');
    return `# ${a.title}\nURL: ${new URL(`/guides/${a.slug}/`, site.url).href}\nUpdated: ${a.updatedAt}\n\n${a.quickAnswer}\n\n${places}\n\n## FAQ\n${faq}`;
  }).join('\n\n---\n\n');
}

function rss(site, articles) {
  const items = articles.map((a) => {
    const url = new URL(`/guides/${a.slug}/`, site.url).href;
    return `<item><title>${esc(a.title)}</title><link>${url}</link><guid>${url}</guid><pubDate>${new Date(a.publishedAt).toUTCString()}</pubDate><description>${esc(a.description)}</description></item>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(site.name)}</title><link>${site.url}</link><description>${esc(site.description)}</description>${items}</channel></rss>`;
}

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#B5854B"/><path d="M14 46V18h22" fill="none" stroke="#FAFAF5" stroke-width="7" stroke-linecap="round"/><circle cx="44" cy="40" r="8" fill="#D94F4F"/></svg>`;

export async function build({ outDir = pjoin(ROOT, 'dist') } = {}) {
  const site = await readJson('site.config.json');
  const taxonomy = await readJson('content/taxonomy.json');
  const articles = await loadArticles(taxonomy);
  const queue = await loadQueue(articles);
  const pages = [];

  const emit = async (path, page, body, lastmod) => {
    const file = pjoin(outDir, path, 'index.html');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, layout({ site, taxonomy, page: { ...page, path }, body }));
    pages.push({ path, lastmod });
  };
  const latest = articles[0]?.updatedAt ?? new Date().toISOString().slice(0, 10);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(pjoin(outDir, 'assets'), { recursive: true });
  await copyFile(pjoin(ROOT, 'src/styles/site.css'), pjoin(outDir, 'assets/site.css'));
  await writeFile(pjoin(outDir, 'assets/logo.svg'), LOGO);

  await emit('/', { title: site.name, description: site.description, jsonLd: websiteLd(site), image: articles[0]?.heroImageUrl }, homePage({ site, articles, taxonomy, queue }), latest);

  for (const a of articles) {
    const path = `/guides/${a.slug}/`;
    const ctx = { district: taxonomy.districts.find((d) => d.slug === a.district), scenario: taxonomy.scenarios.find((s) => s.slug === a.scenario), path };
    await emit(path, {
      title: a.seoTitle || a.title, description: a.description, ogType: 'article', image: a.heroImageUrl,
      published: a.publishedAt, modified: a.updatedAt, sample: a.dataSource === 'sample', jsonLd: articleLd(site, a, ctx),
    }, articlePage({ article: a, taxonomy, related: relatedFor(a, articles) }), a.updatedAt);
  }

  for (const s of taxonomy.scenarios) {
    const path = `/scenario/${s.slug}/`;
    const list = articles.filter((a) => a.scenario === s.slug);
    const title = `${s.label}: where to eat and drink`;
    await emit(path, { title, description: s.blurb, jsonLd: collectionLd(site, { name: title, description: s.blurb, path, articles: list }) },
      hubPage({ title, eyebrow: 'Situation', iconName: s.icon, intro: s.blurb, articles: list, taxonomy, path }), list[0]?.updatedAt ?? latest);
  }

  for (const d of taxonomy.districts) {
    const path = `/district/${d.slug}/`;
    const list = articles.filter((a) => a.district === d.slug);
    const title = `${d.name}, ${d.city}: situational food guides`;
    await emit(path, { title, description: d.blurb, jsonLd: collectionLd(site, { name: title, description: d.blurb, path, articles: list }) },
      hubPage({ title, eyebrow: `${d.city}, ${d.country}`, iconName: 'pin', intro: d.blurb, articles: list, taxonomy, path }), list[0]?.updatedAt ?? latest);
  }

  await emit('/guides/', { title: 'Find a guide: search by city, neighbourhood or place', description: 'Search every Corner Table guide by city, district, situation or place name.' },
    guidesIndexPage({ articles, taxonomy }), latest);

  for (const c of citiesFrom(taxonomy)) {
    const path = `/city/${c.slug}/`;
    const list = articles.filter((a) => c.districts.some((d) => d.slug === a.district));
    const title = `${c.name} food guides by neighbourhood and situation`;
    const description = `Where to eat and drink in ${c.name}, neighbourhood by neighbourhood: ${c.districts.map((d) => d.name).join(', ')}.`;
    await emit(path, { title, description, jsonLd: collectionLd(site, { name: title, description, path, articles: list }) },
      cityPage({ city: c, taxonomy, articles }), list[0]?.updatedAt ?? latest);
  }

  await emit('/districts/', { title: 'Districts we cover', description: 'Neighbourhood-level restaurant and cafe guides.' }, districtsIndex({ taxonomy, articles }), latest);
  await emit('/about/', { title: 'How we pick places', description: 'How Corner Table builds each guide from Google Maps data.' }, aboutPage({ site }), latest);

  await writeFile(pjoin(outDir, 'sitemap.xml'), sitemap(site, pages));
  await writeFile(pjoin(outDir, 'robots.txt'), robots(site));
  await writeFile(pjoin(outDir, 'llms.txt'), llmsTxt(site, articles, taxonomy));
  await writeFile(pjoin(outDir, 'llms-full.txt'), llmsFull(site, articles, taxonomy));
  await writeFile(pjoin(outDir, 'rss.xml'), rss(site, articles));
  await writeFile(pjoin(outDir, 'search-index.json'), JSON.stringify(searchIndex(site, articles, taxonomy)));
  return { pages: pages.length, articles: articles.length };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  build()
    .then((r) => console.log(`Built ${r.pages} pages (${r.articles} guides) -> dist/`))
    .catch((err) => { console.error(err.message); process.exitCode = 1; });
}
