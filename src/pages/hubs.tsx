// Listing pages: situation and neighbourhood hubs, cities index, city page.
import type { BuiltArticle, City, District, Taxonomy } from '../types/content.js';
import type { LunchCity } from '../lib/lunch.js';
import { articlesInCity, citySlug, lunchFor } from '../lib/places.js';
import { LunchCard } from './lunch.js';
import { districtSummary, districtTitle, searchPhrase } from '../lib/district.js';
import { img, plural } from '../lib/util.js';
import { ArticleCard, Breadcrumbs, EmptyState, Icon, SectionHead, ctxFor } from '../components/ui.js';

const Cards = ({ articles, taxonomy, what, lunch = [] }: { articles: BuiltArticle[]; taxonomy: Taxonomy; what: string; lunch?: LunchCity[] }) => (
  <div class="wrap hub-grid section-pad">
    {lunch.map((l) => <LunchCard key={l.slug} city={l} />)}
    {articles.map((a, i) => <ArticleCard key={a.slug} article={a} ctx={ctxFor(a, taxonomy)} i={i} />)}
    {!articles.length && !lunch.length && <EmptyState what={what} />}
  </div>
);

interface HubProps {
  title: string;
  eyebrow: string;
  iconName?: string;
  intro: string;
  articles: BuiltArticle[];
  taxonomy: Taxonomy;
  crumbs: { name: string; path: string }[];
}

export function HubPage({ title, eyebrow, iconName, intro, articles, taxonomy, crumbs }: HubProps) {
  return (
    <>
      <Breadcrumbs items={crumbs} />
      <header class="hub-hero wrap">
        {iconName && <Icon name={iconName} />}
        <span class="eyebrow hub-hero__eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p class="hub-hero__lede">{intro}</p>
      </header>
      <Cards articles={articles} taxonomy={taxonomy} what={title} />
    </>
  );
}

const guidesIn = (articles: BuiltArticle[], d: District) => articles.filter((a) => a.district === d.slug);

/** Every place in one guide, linked to its write-up. */
function GuidePlaces({ article, district, taxonomy }: { article: BuiltArticle; district: District; taxonomy: Taxonomy }) {
  const phrase = searchPhrase(taxonomy, article.scenario);
  // An occasion guide shares its situation with the year-round one, so its own title tells them apart.
  const heading = article.occasion ? article.title : `${phrase.charAt(0).toUpperCase() + phrase.slice(1)} in ${district.name}`;
  const path = `/guides/${article.slug}/`;
  return (
    <section aria-labelledby={`${article.slug}-h`}>
      <h2 id={`${article.slug}-h`}>{heading}</h2>
      <ul>{article.places.map((p) => (
        <li key={p.id}><a href={`${path}#${p.id}`}>{p.name}</a>: {p.category}, {p.rating.toFixed(1)} on Google. Best for: {p.bestFor}.</li>
      ))}</ul>
      <p><a href={path}>{article.title}</a></p>
    </section>
  );
}

interface DistrictPageProps { district: District; articles: BuiltArticle[]; allArticles: BuiltArticle[]; taxonomy: Taxonomy; crumbs: { name: string; path: string }[] }

/** A neighbourhood: what the guides cover, every place in them, then other neighbourhoods in the city. */
export function DistrictPage({ district, articles, allArticles, taxonomy, crumbs }: DistrictPageProps) {
  const summary = districtSummary(district, articles, taxonomy);
  const nearby = taxonomy.districts.filter((d) => citySlug(d) === citySlug(district) && d.slug !== district.slug && guidesIn(allArticles, d).length > 0);
  return (
    <>
      <Breadcrumbs items={crumbs} />
      <header class="hub-hero wrap">
        <Icon name="pin" />
        <span class="eyebrow hub-hero__eyebrow">{district.city}, {district.country}</span>
        <h1>{districtTitle(district)}</h1>
        <p class="hub-hero__lede">{district.blurb}</p>
        {summary && <p>{summary}</p>}
      </header>
      <Cards articles={articles} taxonomy={taxonomy} what={district.name} />
      {articles.length > 0 && <div class="wrap section-pad district-places">{articles.map((a) => <GuidePlaces key={a.slug} article={a} district={district} taxonomy={taxonomy} />)}</div>}
      {nearby.length > 0 && (
        <nav class="wrap section-pad" aria-labelledby="nearby-h">
          <h2 id="nearby-h">More neighbourhoods in {district.city}</h2>
          <div class="chips">{nearby.map((d) => <a key={d.slug} class="chip" href={`/district/${d.slug}/`}>{d.name}</a>)}</div>
        </nav>
      )}
    </>
  );
}

function DistrictTile({ district, guides }: { district: District; guides: BuiltArticle[] }) {
  return (
    <a class="district" href={`/district/${district.slug}/`}>
      <img src={guides[0]?.heroSrc ?? img(`district-${district.slug}`, 800, 600)} alt={`Street scene in ${district.name}`} loading="lazy" width={800} height={600} />
      <div class="district__body">
        <span class="mono district__meta">{district.city} · {guides.length ? plural(guides.length, 'guide') : 'coming soon'}</span>
        <h3>{district.name}</h3>
        <p>{district.blurb}</p>
      </div>
    </a>
  );
}

export function CitiesIndex({ cities, articles, lunch }: { cities: City[]; articles: BuiltArticle[]; lunch: LunchCity[] }) {
  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', path: '/' }, { name: 'Cities', path: '/cities/' }]} />
      <header class="hub-hero wrap">
        <span class="eyebrow">City index</span>
        <h1>Cities and neighbourhoods</h1>
        <p class="hub-hero__lede">We write about neighbourhoods, not whole cities. A neighbourhood is small enough to walk between every place in a guide.</p>
      </header>
      <div class="wrap section-pad city-groups">
        {cities.map((c) => (
          <section key={c.slug} class="city-group" aria-labelledby={`city-${c.slug}`}>
            <SectionHead eyebrow={c.country} title={c.name} id={`city-${c.slug}`}>
              <a class="btn btn--ghost" href={`/city/${c.slug}/`}>{c.name} guides <Icon name="arrow" /></a>
            </SectionHead>
            <div class="district-list">
              {c.districts.map((d) => <DistrictTile key={d.slug} district={d} guides={guidesIn(articles, d)} />)}
              {lunchFor(lunch, c).map((l) => <LunchCard key={l.slug} city={l} />)}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

export function CityPage({ city, taxonomy, articles, lunch }: { city: City; taxonomy: Taxonomy; articles: BuiltArticle[]; lunch?: LunchCity[] }) {
  const list = articlesInCity(articles, city);
  const guides = list.length + (lunch?.length ?? 0);
  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', path: '/' }, { name: 'Cities', path: '/cities/' }, { name: city.name, path: `/city/${city.slug}/` }]} />
      <header class="hub-hero wrap">
        <Icon name="pin" />
        <span class="eyebrow hub-hero__eyebrow">{city.country}</span>
        <h1>{city.districts.length ? `${city.name}, by neighbourhood` : `Where to eat in ${city.name}`}</h1>
        <p class="hub-hero__lede">{city.districts.length ? `${plural(guides, 'guide')} across ${plural(city.districts.length, 'neighbourhood')} of ${city.name}.` : `${plural(guides, 'guide')} so far. Neighbourhood guides for ${city.name} are on the way.`}</p>
        {city.districts.length > 0 && <div class="chips hub-hero__actions">
          <a class="btn btn--primary" href={`/guides/?city=${city.slug}`}>Search {city.name} <Icon name="search" /></a>
          {taxonomy.scenarios.map((s) => <a key={s.slug} class="chip" href={`/guides/?city=${city.slug}&scenario=${s.slug}`}><Icon name={s.icon} /> {s.short}</a>)}
        </div>}
      </header>
      <div class="wrap district-list">{city.districts.map((d) => <DistrictTile key={d.slug} district={d} guides={guidesIn(articles, d)} />)}</div>
      <Cards articles={list} taxonomy={taxonomy} what={`${city.name}`} lunch={lunch} />
    </>
  );
}
