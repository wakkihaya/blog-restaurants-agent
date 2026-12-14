// Listing pages: situation and neighbourhood hubs, cities index, city page, methodology.
import type { BuiltArticle, City, District, SiteConfig, Taxonomy } from '../types/content.js';
import { articlesInCity, citiesFrom } from '../lib/places.js';
import { img, plural } from '../lib/util.js';
import { ArticleCard, Breadcrumbs, EmptyState, Icon, SectionHead, ctxFor } from '../components/ui.js';

const Cards = ({ articles, taxonomy, what }: { articles: BuiltArticle[]; taxonomy: Taxonomy; what: string }) => (
  <div class="wrap hub-grid section-pad">
    {articles.length
      ? articles.map((a, i) => <ArticleCard key={a.slug} article={a} ctx={ctxFor(a, taxonomy)} i={i} />)
      : <EmptyState what={what} />}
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

const countFor = (articles: BuiltArticle[], d: District) => articles.filter((a) => a.district === d.slug).length;

function DistrictTile({ district, guides }: { district: District; guides: number }) {
  return (
    <a class="district" href={`/district/${district.slug}/`}>
      <img src={img(`district-${district.slug}`, 800, 600)} alt={`Street scene in ${district.name}`} loading="lazy" width={800} height={600} />
      <div class="district__body">
        <span class="mono district__meta">{district.city} · {guides ? plural(guides, 'guide') : 'coming soon'}</span>
        <h3>{district.name}</h3>
        <p>{district.blurb}</p>
      </div>
    </a>
  );
}

export function CitiesIndex({ taxonomy, articles }: { taxonomy: Taxonomy; articles: BuiltArticle[] }) {
  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', path: '/' }, { name: 'Cities', path: '/cities/' }]} />
      <header class="hub-hero wrap">
        <span class="eyebrow">City index</span>
        <h1>Cities and neighbourhoods</h1>
        <p class="hub-hero__lede">We write about neighbourhoods, not whole cities. A neighbourhood is small enough to walk between every place in a guide.</p>
      </header>
      <div class="wrap section-pad city-groups">
        {citiesFrom(taxonomy).map((c) => (
          <section key={c.slug} class="city-group" aria-labelledby={`city-${c.slug}`}>
            <SectionHead eyebrow={c.country} title={c.name} id={`city-${c.slug}`}>
              <a class="btn btn--ghost" href={`/city/${c.slug}/`}>{c.name} guides <Icon name="arrow" /></a>
            </SectionHead>
            <div class="district-list">{c.districts.map((d) => <DistrictTile key={d.slug} district={d} guides={countFor(articles, d)} />)}</div>
          </section>
        ))}
      </div>
    </>
  );
}

export function CityPage({ city, taxonomy, articles }: { city: City; taxonomy: Taxonomy; articles: BuiltArticle[] }) {
  const list = articlesInCity(articles, city);
  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', path: '/' }, { name: 'Cities', path: '/cities/' }, { name: city.name, path: `/city/${city.slug}/` }]} />
      <header class="hub-hero wrap">
        <Icon name="pin" />
        <span class="eyebrow hub-hero__eyebrow">{city.country}</span>
        <h1>{city.name}, by neighbourhood</h1>
        <p class="hub-hero__lede">{plural(list.length, 'situational guide')} across {plural(city.districts.length, 'neighbourhood')} of {city.name}.</p>
        <div class="chips hub-hero__actions">
          <a class="btn btn--primary" href={`/guides/?city=${city.slug}`}>Search {city.name} <Icon name="search" /></a>
          {taxonomy.scenarios.map((s) => <a key={s.slug} class="chip" href={`/guides/?city=${city.slug}&scenario=${s.slug}`}><Icon name={s.icon} /> {s.short}</a>)}
        </div>
      </header>
      <div class="wrap district-list">{city.districts.map((d) => <DistrictTile key={d.slug} district={d} guides={countFor(articles, d)} />)}</div>
      <Cards articles={list} taxonomy={taxonomy} what={`${city.name}`} />
    </>
  );
}

const STEPS: [string, string][] = [
  ['01 · Topic', 'A scheduled job picks the next pair of neighbourhood and situation from the topic queue, e.g. "Mission District" × "laptop-friendly".'],
  ['02 · Discover', 'An agent asks Google Maps situation-specific questions inside the neighbourhood — "cafés where people stay for hours with a laptop", "brunch with a covered patio that welcomes dogs" — and collects candidates plus what visitors say about each.'],
  ['03 · Verify', 'For every candidate we fetch the listing itself from Google Maps: rating, review count, price, opening hours, attributes such as dogs allowed, and recent reviews. Places that fail a hard requirement (a dog guide needs "dogs allowed") are dropped.'],
  ['04 · Score', 'A Bayesian-adjusted rating (so 4.9 from 12 reviews does not beat 4.7 from 900) is combined with situation signals: matching attributes, what reviews and visitors mention, and how many of the situation searches surfaced the place.'],
  ['05 · Draft', 'A language model writes the guide from the verified listing data, using the visitor insights only to decide what matters. Ratings, hours and prices come from the listing, never from the model.'],
  ['06 · Publish', 'The guide is validated against the schema and published. Each guide shows its last-updated date and is re-checked on a schedule.'],
];

export function AboutPage({ site }: { site: SiteConfig }) {
  return (
    <>
      <Breadcrumbs items={[{ name: 'Home', path: '/' }, { name: 'How we pick', path: '/about/' }]} />
      <header class="hub-hero wrap wrap--narrow">
        <span class="eyebrow">Methodology</span>
        <h1>How we pick places</h1>
        <p class="hub-hero__lede">{site.name} answers one narrow question per guide: where should I go in this neighbourhood, in this situation? Here is exactly how each list is built.</p>
      </header>
      <div class="wrap wrap--narrow section-pad">
        <div class="about-grid">{STEPS.map(([h, t], i) => <div key={h} class="step reveal" style={`--i:${i}`}><span class="mono">{h}</span><p>{t}</p></div>)}</div>
        <h2>What we don't do</h2>
        <ul class="signal-list">
          <li><Icon name="check" /> We don't accept payment for placement.</li>
          <li><Icon name="check" /> We don't publish a place with fewer than the minimum review count, however good it looks.</li>
          <li><Icon name="check" /> We don't rewrite reviews. Excerpts are quoted from Google Maps with the reviewer's display name, and link back to the listing.</li>
        </ul>
      </div>
    </>
  );
}
