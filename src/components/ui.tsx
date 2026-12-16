// Small presentational building blocks shared by every page.
import type { ComponentChildren } from 'preact';
import type { ArticleContext, BuiltArticle, Place, Scenario, Taxonomy } from '../types/content.js';
import { formatDate, plural, tilt } from '../lib/util.js';

const ICONS = {
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  rain: '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/>',
  paw: '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  laptop: '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  lightbulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, class: cls = 'icon' }: { name: string; class?: string }) {
  const paths = ICONS[name as IconName] ?? '';
  return (
    <svg class={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: paths }} />
  );
}

export function Stars({ rating }: { rating: number }) {
  const half = Math.round(rating * 2) / 2;
  const state = (n: number) => (half >= n ? 'on' : half >= n - 0.5 ? 'half' : 'off');
  return (
    <span class="stars" role="img" aria-label={`${rating.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => <span key={n} class={`star star--${state(n)}`}><Icon name="star" class="star__svg" /></span>)}
    </span>
  );
}

/** Inline script/JSON payload; content is authored by us, never user input. */
export const Script = ({ code, type }: { code: string; type?: string }) =>
  <script type={type} dangerouslySetInnerHTML={{ __html: code }} />;

export const ctxFor = (article: Pick<BuiltArticle, 'scenario' | 'district'>, taxonomy: Taxonomy): ArticleContext => ({
  scenario: taxonomy.scenarios.find((s) => s.slug === article.scenario)!,
  district: taxonomy.districts.find((d) => d.slug === article.district)!,
});

const average = (places: Place[]) => places.reduce((s, p) => s + p.rating, 0) / places.length;

export function ArticleCard({ article, ctx, variant = '', i = 0 }: { article: BuiltArticle; ctx: ArticleContext; variant?: string; i?: number }) {
  const rot = variant === 'card--lead' ? -0.6 : tilt(article.slug, 1.4);
  const media = (
    <div class="card__media">
      <img src={article.heroSrc} alt={article.heroAlt} loading="lazy" width={900} height={600} />
      <span class="card__label chip chip--scenario"><Icon name={ctx.scenario.icon} /> {ctx.scenario.short}</span>
    </div>
  );
  const body = (
    <div class="card__body">
      <span class="eyebrow">{ctx.district.name} · {ctx.district.city}</span>
      <h3 class="card__title">{article.title}</h3>
      <p class="card__dek">{article.description}</p>
      <div class="card__meta mono">
        <span>{plural(article.places.length, 'place')}</span>
        <span>avg {average(article.places).toFixed(1)}★</span>
        <span>{formatDate(article.updatedAt)}</span>
      </div>
    </div>
  );
  return (
    <a class={`card ${variant} reveal`} style={`--rot:${rot.toFixed(2)}deg;--i:${i}`} href={`/guides/${article.slug}/`}>
      {variant === 'card--wide' ? <div class="card__inner-row">{media}{body}</div> : <>{media}{body}</>}
    </a>
  );
}

export interface Crumb { name: string; path: string }

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav class="breadcrumbs wrap" aria-label="Breadcrumb">
      <ol>
        {items.map((c, i) => (i === items.length - 1
          ? <li key={c.path} aria-current="page">{c.name}</li>
          : <li key={c.path}><a href={c.path}>{c.name}</a></li>))}
      </ol>
    </nav>
  );
}

export function SectionHead({ eyebrow, title, id, children }: { eyebrow: string; title: string; id: string; children?: ComponentChildren }) {
  return (
    <div class="section-head">
      <div><span class="eyebrow">{eyebrow}</span><h2 id={id}>{title}</h2></div>
      {children}
    </div>
  );
}

export const ScenarioChip = ({ scenario, href }: { scenario: Scenario; href?: string }) =>
  href
    ? <a class="chip chip--scenario" href={href}><Icon name={scenario.icon} /> {scenario.label}</a>
    : <span class="chip chip--scenario"><Icon name={scenario.icon} /> {scenario.label}</span>;

export function EmptyState({ what }: { what: string }) {
  return (
    <div class="empty">
      <Icon name="calendar" />
      <h2>Nothing published here yet</h2>
      <p>{what} is in the pipeline queue. The scheduled job publishes it once enough places pass the rating and review thresholds.</p>
      <a class="btn btn--ghost" href="/guides/">Browse all guides</a>
    </div>
  );
}

// Hand-drawn-ish district map: pins positioned from lat/lng inside the bounding box.
export function MiniMap({ places }: { places: Pick<Place, 'id' | 'name' | 'lat' | 'lng'>[] }) {
  const W = 260, H = 200, PAD = 28;
  const lats = places.map((p) => p.lat), lngs = places.map((p) => p.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const x = (lng: number) => PAD + ((lng - minLng) / (maxLng - minLng || 1)) * (W - PAD * 2);
  const y = (lat: number) => H - PAD - ((lat - minLat) / (maxLat - minLat || 1)) * (H - PAD * 2);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Map sketch of the ${places.length} places`}>
      <rect width={W} height={H} fill="#E8D5A0" opacity=".45" />
      <path d={`M0 ${H * 0.86} C ${W * 0.3} ${H * 0.7}, ${W * 0.6} ${H * 0.98}, ${W} ${H * 0.8} L ${W} ${H} L 0 ${H} Z`} fill="#2C3E6B" opacity=".12" />
      <g stroke="#B5854B" stroke-width="5" stroke-linecap="round" opacity=".35">
        {[0.22, 0.5, 0.78].map((f) => <line key={`h${f}`} x1="0" y1={H * f} x2={W} y2={H * f + 14} />)}
        {[0.3, 0.62].map((f) => <line key={`v${f}`} x1={W * f} y1="0" x2={W * f - 18} y2={H} />)}
      </g>
      {places.map((p, i) => (
        <a key={p.id} href={`#${p.id}`}>
          <g transform={`translate(${x(p.lng).toFixed(1)} ${y(p.lat).toFixed(1)})`}>
            <circle r="11" fill="#D94F4F" stroke="#FAFAF5" stroke-width="2.5" />
            <text y="4" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="#FAFAF5">{i + 1}</text>
            <title>{p.name}</title>
          </g>
        </a>
      ))}
    </svg>
  );
}
