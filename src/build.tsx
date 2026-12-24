// Static site build: content (repo + Vercel Blob) -> dist/ HTML, CSS and feeds.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { VNode } from 'preact';
import { render } from 'preact-render-to-string';
import * as sass from 'sass';
import type { BuiltArticle, SiteConfig, Taxonomy, Topic } from './types/content.js';
import { topicKey } from './types/content.js';
import { Layout, type PageMeta } from './components/layout.js';
import { HomePage } from './pages/home.js';
import { ArticlePage } from './pages/article.js';
import { GuidesPage } from './pages/guides.js';
import { CitiesIndex, CityPage, DistrictPage, HubPage } from './pages/hubs.js';
import { LunchCityPage, lunchCrumbs } from './pages/lunch.js';
import { lunchPath, lunchTitle, validLunchCities, withLunchTitles, type LunchCity } from './lib/lunch.js';
import { loadLunchBlobs } from '../pipeline/lunch-store.js';
import { articlesInCity, citiesWithLunch, lunchFor, searchIndex } from './lib/places.js';
import { articleLd, collectionLd, linkListLd, websiteLd } from './lib/schema.js';
import { cityCrumbs, districtCrumbs, guideTitle, hubDescription, parseTitleOverrides, scenarioCrumbs } from './lib/seo.js';
import { districtDescription, districtTitle } from './lib/district.js';
import { ctxFor } from './components/ui.js';
import { photoSigner } from '../pipeline/photo.js';
import { cardSigner, type CardSigner } from '../pipeline/og.js';

/** Shown when Google can't return a place photo: a plain warm card, no stock image. */
const PHOTO_FALLBACK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"><rect width="800" height="600" fill="#EDE4D6"/><circle cx="400" cy="290" r="70" fill="none" stroke="#C9B9A2" stroke-width="10"/><path d="M370 260v60M430 260v60M400 250v80" stroke="#C9B9A2" stroke-width="10" stroke-linecap="round"/></svg>';
import { loadBlobArticles, loadPlannedDistricts, prepareArticles, relatedFor, withDistricts, type BlobOptions } from './build/articles.js';
import { llmsFull, llmsTxt, robots, rss, sitemap, type PageEntry } from './build/feeds.js';
import { FEATURED_BADGE_SVG, LOGO_SVG, WEB_MANIFEST, renderFaviconIco, renderIconPng } from './build/favicon.js';

export { loadBlobArticles, prepareArticles } from './build/articles.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async <T,>(rel: string): Promise<T> => JSON.parse(await readFile(join(ROOT, rel), 'utf8')) as T;

interface Ctx { site: SiteConfig; taxonomy: Taxonomy; articles: BuiltArticle[]; lunch: LunchCity[]; outDir: string; pages: PageEntry[]; latest: string; cards: CardSigner | null }

/** The page's share image: a designed card (with the given guide's photo) when the build can sign one, else that guide's photo. */
const shareImage = (ctx: Ctx, card: { title: string; eyebrow: string; chip?: string }, from?: BuiltArticle): string | undefined =>
  ctx.cards ? ctx.cards.src({ ...card, place: from?.heroPlace?.googlePlaceId, photoName: from?.heroPlace?.photoName }) : from?.heroImageUrl;

async function emit(ctx: Ctx, page: PageMeta, body: VNode, lastmod: string): Promise<void> {
  const html = `<!DOCTYPE html>${render(<Layout site={ctx.site} taxonomy={ctx.taxonomy} page={page}>{body}</Layout>)}`;
  const file = join(ctx.outDir, page.path, 'index.html');
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html);
  ctx.pages.push({ path: page.path, lastmod, noindex: page.noindex });
}

const newest = (list: BuiltArticle[], fallback: string): string => list[0]?.updatedAt ?? fallback;

async function emitGuides(ctx: Ctx): Promise<void> {
  const { site, taxonomy, articles } = ctx;
  for (const a of articles) {
    const path = `/guides/${a.slug}/`;
    const { district, scenario } = ctxFor(a, taxonomy);
    await emit(ctx, {
      path, title: guideTitle(a.seoTitle || a.title, a.updatedAt, a.occasion), description: a.description, ogType: 'article', image: shareImage(ctx, { title: a.seoTitle || a.title, eyebrow: `${district.name} · ${district.city}`, chip: scenario.short }, a),
      published: a.publishedAt, modified: a.updatedAt, sample: a.dataSource === 'sample', jsonLd: articleLd(site, a, { district, scenario, path }),
    }, <ArticlePage article={a} taxonomy={taxonomy} related={relatedFor(a, articles, taxonomy)} />, a.updatedAt);
  }
}

async function emitHubs(ctx: Ctx): Promise<void> {
  const { site, taxonomy, articles, latest } = ctx;
  for (const s of taxonomy.scenarios) {
    const path = `/scenario/${s.slug}/`;
    const list = articles.filter((a) => a.scenario === s.slug);
    const title = `${s.label}: where to eat and drink`;
    const crumbs = scenarioCrumbs(s);
    const description = hubDescription(s.blurb, list.map((a) => ctxFor(a, taxonomy).district.name), 'Neighbourhoods:');
    await emit(ctx, { path, title, description, image: shareImage(ctx, { title: s.label, eyebrow: 'Where to eat and drink', chip: s.short }, list[0]), noindex: !list.length, jsonLd: collectionLd(site, { name: title, description, path, articles: list, crumbs }) },
      <HubPage title={title} eyebrow="Situation" iconName={s.icon} intro={s.blurb} articles={list} taxonomy={taxonomy} crumbs={crumbs} />, newest(list, latest));
  }
  for (const d of taxonomy.districts) {
    const path = `/district/${d.slug}/`;
    const list = articles.filter((a) => a.district === d.slug);
    const title = districtTitle(d);
    const crumbs = districtCrumbs(d);
    const description = districtDescription(d, list);
    await emit(ctx, { path, title, description, image: shareImage(ctx, { title: `Where to eat in ${d.name}`, eyebrow: `${d.name} · ${d.city}` }, list[0]), noindex: !list.length, jsonLd: collectionLd(site, { name: title, description, path, articles: list, crumbs }) },
      <DistrictPage district={d} articles={list} allArticles={articles} taxonomy={taxonomy} crumbs={crumbs} />, newest(list, latest));
  }
  for (const c of citiesWithLunch(taxonomy, ctx.lunch)) {
    const path = `/city/${c.slug}/`;
    const list = articlesInCity(articles, c);
    const lunch = lunchFor(ctx.lunch, c);
    const title = `${c.name} food guides by neighbourhood and situation`;
    const description = c.districts.length
      ? `Where to eat and drink in ${c.name}, neighbourhood by neighbourhood: ${c.districts.map((d) => d.name).join(', ')}.`
      : `Where to eat in ${c.name}: ${lunch.length ? lunch.map(lunchTitle).join('; ') : 'guides coming soon'}, with the lunch spots TikTok creators film.`;
    await emit(ctx, { path, title, description, image: shareImage(ctx, { title: `${c.name} food guides by neighbourhood`, eyebrow: `${c.name} · ${c.country}` }, list[0]), noindex: !list.length && !lunch.length, jsonLd: collectionLd(site, { name: title, description, path, articles: list, crumbs: cityCrumbs(c) }) },
      <CityPage city={c} taxonomy={taxonomy} articles={articles} lunch={lunch} />, newest(list, latest));
  }
}

/** Each "Lunch in my city" post is a guide at /guides/lunch-in-my-city-<city>/. */
async function emitLunch(ctx: Ctx): Promise<void> {
  const { site, lunch } = ctx;
  for (const c of lunch) {
    const path = lunchPath(c);
    const modified = c.updatedAt ?? c.fetchedAt;
    const hero = c.spots?.[0];
    const links = c.spots?.length
      ? c.spots.map((sp) => ({ name: sp.name, url: sp.mapsUri ?? `${site.url}${path}#${sp.id}` }))
      : c.videos.map((v) => ({ name: v.spot ?? `@${v.author}`, url: v.url }));
    await emit(ctx, {
      path, title: c.seoTitle ?? lunchTitle(c), description: c.description, ogType: 'article', published: c.fetchedAt, modified,
      image: ctx.cards ? ctx.cards.src({ title: c.seoTitle ?? lunchTitle(c), eyebrow: `${c.city} · ${c.country}`, chip: 'Lunch', place: hero?.googlePlaceId, photoName: hero?.photoName }) : undefined,
      jsonLd: linkListLd(site, { name: lunchTitle(c), description: c.description, path, crumbs: lunchCrumbs(c), links }),
    }, <LunchCityPage city={c} cities={lunch} />, modified);
  }
}

async function writeFeeds(ctx: Ctx): Promise<void> {
  const { site, taxonomy, articles, outDir } = ctx;
  await Promise.all([
    writeFile(join(outDir, 'sitemap.xml'), sitemap(site, ctx.pages)),
    writeFile(join(outDir, 'robots.txt'), robots(site)),
    writeFile(join(outDir, 'llms.txt'), llmsTxt(site, articles, taxonomy)),
    writeFile(join(outDir, 'llms-full.txt'), llmsFull(site, articles, taxonomy)),
    writeFile(join(outDir, 'rss.xml'), rss(site, articles)),
    writeFile(join(outDir, 'search-index.json'), JSON.stringify(searchIndex(site, articles, taxonomy))),
  ]);
}

async function writeAssets(outDir: string, site: SiteConfig): Promise<void> {
  await mkdir(join(outDir, 'assets'), { recursive: true });
  const { css } = sass.compile(join(ROOT, 'src/styles/site.scss'), { style: 'compressed' });
  // Favicon set at the root, where browsers and crawlers look for /favicon.ico.
  await Promise.all([
    writeFile(join(outDir, 'assets/site.css'), css),
    writeFile(join(outDir, 'assets/logo.svg'), LOGO_SVG),
    writeFile(join(outDir, 'assets/featured-badge.svg'), FEATURED_BADGE_SVG),
    writeFile(join(outDir, 'assets/photo-fallback.svg'), PHOTO_FALLBACK_SVG),
    writeFile(join(outDir, 'favicon.svg'), LOGO_SVG),
    writeFile(join(outDir, 'favicon.ico'), renderFaviconIco()),
    writeFile(join(outDir, 'apple-touch-icon.png'), renderIconPng(180, { fullBleed: true })),
    writeFile(join(outDir, 'icon-192.png'), renderIconPng(192)),
    writeFile(join(outDir, 'icon-512.png'), renderIconPng(512)),
    writeFile(join(outDir, 'site.webmanifest'), WEB_MANIFEST(site.name)),
  ]);
}

/** Lunch posts from Blob; a read error is logged and the site builds without them. */
async function lunchCities({ env = process.env, loadLunch = loadLunchBlobs, log = console.warn }: BlobOptions = {}): Promise<LunchCity[]> {
  try {
    return validLunchCities(await loadLunch(env), log);
  } catch (err) {
    log(`[build] could not read lunch posts from Blob: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

/** Signed Google photo URLs for lunch spots; without a signer, pages use placeholders. */
const withSpotPhotos = (cities: LunchCity[], signer: ReturnType<typeof photoSigner>): LunchCity[] =>
  signer ? cities.map((c) => (c.spots ? { ...c, spots: c.spots.map((sp) => { const photoSrc = signer.src(sp, 800); return photoSrc ? { ...sp, photoSrc } : sp; }) } : c)) : cities;

export interface BuildResult { pages: number; articles: number; fromBlob: number }

export async function build({ outDir = join(ROOT, 'dist'), blob }: { outDir?: string; blob?: BlobOptions } = {}): Promise<BuildResult> {
  const site = await readJson<SiteConfig>('site.config.json');
  const base = await readJson<Taxonomy>('content/taxonomy.json');
  const { queue } = await readJson<{ queue: Topic[] }>('pipeline/topics.json');
  // Neighbourhoods the scout found live in Blob; a guide there is valid, and its hub appears once it has one.
  const planned = await loadPlannedDistricts(blob);
  const remote = await loadBlobArticles(withDistricts(base, planned), blob);
  const taxonomy = withDistricts(base, planned, remote);
  // Every guide is bylined by the site desk (also renames older Blob guides).
  const secret = (blob?.env ?? process.env).CRON_SECRET;
  const titles = parseTitleOverrides(await readJson<unknown>('content/seo-titles.json').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return {};
    throw err;
  }));
  const articles = prepareArticles(remote, photoSigner(secret))
    .map((a) => ({ ...a, author: site.author.name, ...(titles[a.slug] ? { seoTitle: titles[a.slug] } : {}) }));
  const done = new Set(articles.map(topicKey));
  const upcoming = queue.filter((t) => !done.has(topicKey(t))).slice(0, 3);
  const signer = photoSigner(secret);
  const lunch = withSpotPhotos(withLunchTitles(await lunchCities(blob), titles), signer);
  const ctx: Ctx = { site, taxonomy, articles, lunch, outDir, pages: [], latest: newest(articles, new Date().toISOString().slice(0, 10)), cards: cardSigner(secret) };

  await rm(outDir, { recursive: true, force: true });
  await writeAssets(outDir, site);
  await emit(ctx, { path: '/', title: site.name, description: site.description, jsonLd: websiteLd(site), image: shareImage(ctx, { title: 'Where to eat right now, for this exact moment', eyebrow: site.name }, articles[0]) },
    <HomePage site={site} articles={articles} taxonomy={taxonomy} upcoming={upcoming} lunch={lunch} />, ctx.latest);
  await emitGuides(ctx);
  await emitHubs(ctx);
  await emit(ctx, { path: '/guides/', title: 'Find a guide: search by city, neighbourhood or place', description: `Search every ${site.name} guide by city, neighbourhood, situation or place name. Each guide ranks a handful of places for one moment in one neighbourhood.`, image: shareImage(ctx, { title: 'Find a guide by city, neighbourhood or place', eyebrow: site.name }, articles[0]) },
    <GuidesPage articles={articles} taxonomy={taxonomy} />, ctx.latest);
  await emit(ctx, { path: '/cities/', title: 'Cities and neighbourhoods', description: `Every city and neighbourhood ${site.name} covers, with restaurant and café guides for specific moments: rainy days, late nights, eating alone and more.`, image: shareImage(ctx, { title: 'Cities and neighbourhoods', eyebrow: site.name }, articles[0]) },
    <CitiesIndex cities={citiesWithLunch(taxonomy, lunch)} articles={articles} lunch={lunch} />, ctx.latest);
  await emitLunch(ctx);
  await writeFeeds(ctx);
  return { pages: ctx.pages.length, articles: articles.length, fromBlob: remote.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  build()
    .then((r) => process.stdout.write(`Built ${r.pages} pages (${r.articles} guides, ${r.fromBlob} from Vercel Blob) -> dist/\n`))
    .catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`); process.exitCode = 1; });
}
