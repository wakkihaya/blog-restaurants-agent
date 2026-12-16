// Home: get people to the right guide in one or two taps.
//   1. Finder: city + situation, submits to /guides/ (no JS needed)
//   2. Cities: a grid that grows as cities are added (coming-soon until a city has guides)
//   3. Situations: one tile per situation
//   4. Latest guides
import type { BuiltArticle, City, SiteConfig, Taxonomy, Topic } from '../types/content.js';
import type { LunchCity } from '../lib/lunch.js';
import { articlesInCity, citiesFrom, citiesWithLunch, lunchFor } from '../lib/places.js';
import { img, plural } from '../lib/util.js';
import { ArticleCard, Icon, SectionHead, ctxFor } from '../components/ui.js';
import { Finder } from '../components/finder.js';

interface HomeProps {
  site: SiteConfig;
  articles: BuiltArticle[];
  taxonomy: Taxonomy;
  upcoming: Topic[];
  lunch?: LunchCity[];
}

function CityCard({ city, guides, i, extra = 0 }: { city: City; guides: BuiltArticle[]; i: number; extra?: number }) {
  const count = guides.length + extra;
  return (
    <a class={`city-card reveal${count ? '' : ' city-card--soon'}`} style={`--i:${i}`} href={`/city/${city.slug}/`}>
      <img src={guides[0]?.heroSrc ?? img(`city-${city.slug}`, 640, 420)} alt="" loading="lazy" width={640} height={420} />
      <span class="city-card__body">
        <span class="mono city-card__country">{city.country}</span>
        <span class="city-card__name">{city.name}</span>
        <span class="city-card__meta">
          {count ? plural(count, 'guide') : 'Coming soon'}{city.districts.length ? ` · ${plural(city.districts.length, 'neighbourhood')}` : ''}
        </span>
      </span>
    </a>
  );
}

function Hero({ site, cities, taxonomy }: { site: SiteConfig; cities: City[]; taxonomy: Taxonomy }) {
  return (
    <section class="home-hero" aria-labelledby="home-h">
      <div class="wrap home-hero__inner">
        <span class="hero__scribble">not another “best 50 in the city” list</span>
        <h1 id="home-h" class="home-hero__title">Where to eat <em>right now</em>, for <em>this exact</em> moment.</h1>
        <p class="home-hero__lede">{site.description}</p>
        <Finder cities={cities} scenarios={taxonomy.scenarios} mode="jump" />
      </div>
    </section>
  );
}

function Situations({ taxonomy, articles }: { taxonomy: Taxonomy; articles: BuiltArticle[] }) {
  const count = (slug: string) => articles.filter((a) => a.scenario === slug).length;
  return (
    <section class="section section--kraft" aria-labelledby="sit-h">
      <div class="wrap">
        <SectionHead eyebrow="Browse by situation" title="What's the moment?" id="sit-h" />
        <div class="situation-row">
          {taxonomy.scenarios.map((s, i) => (
            <a key={s.slug} class="situation reveal" style={`--i:${i}`} href={`/scenario/${s.slug}/`}>
              <Icon name={s.icon} />
              <span class="situation__label">{s.label}</span>
              <span class="situation__count mono">{count(s.slug) ? plural(count(s.slug), 'guide') : 'soon'}</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

function Latest({ articles, taxonomy, upcoming }: { articles: BuiltArticle[]; taxonomy: Taxonomy; upcoming: Topic[] }) {
  return (
    <section class="section section--torn torn-top" aria-labelledby="latest-h">
      <div class="wrap">
        <SectionHead eyebrow="Latest field notes" title="New guides" id="latest-h">
          <a class="btn btn--ghost" href="/guides/">All guides <Icon name="arrow" /></a>
        </SectionHead>
        {articles.length > 0
          ? <div class="hub-grid">{articles.slice(0, 6).map((a, i) => <ArticleCard key={a.slug} article={a} ctx={ctxFor(a, taxonomy)} i={i} />)}</div>
          : <p class="empty-line">The first guides are being researched now.</p>}
        {upcoming.length > 0 && (
          <p class="upcoming mono"><span class="hand">next up →</span> {upcoming.map((t) => t.workingTitle).join(' · ')}</p>
        )}
      </div>
    </section>
  );
}

export function HomePage({ site, articles, taxonomy, upcoming, lunch = [] }: HomeProps) {
  const cities = citiesWithLunch(taxonomy, lunch);
  return (
    <>
      <Hero site={site} cities={citiesFrom(taxonomy)} taxonomy={taxonomy} />
      <section class="section" aria-labelledby="city-h">
        <div class="wrap">
          <SectionHead eyebrow="Browse by city" title="Pick a city" id="city-h">
            <a class="btn btn--ghost" href="/cities/">All cities <Icon name="arrow" /></a>
          </SectionHead>
          <div class="city-grid">
            {cities.map((c, i) => <CityCard key={c.slug} city={c} guides={articlesInCity(articles, c)} extra={lunchFor(lunch, c) ? 1 : 0} i={i} />)}
          </div>
        </div>
      </section>
      <Situations taxonomy={taxonomy} articles={articles} />
      <Latest articles={articles} taxonomy={taxonomy} upcoming={upcoming} />
    </>
  );
}
