// A single guide: quick answer, method, ranked places with Google Maps facts, comparison, FAQ.
import type { BuiltArticle, Methodology, Place, Review, Taxonomy } from '../types/content.js';
import { compactNumber, formatDate, img, mapsSearchUrl, tilt } from '../lib/util.js';
import { ArticleCard, Breadcrumbs, Icon, MiniMap, ScenarioChip, SectionHead, Stars, ctxFor } from '../components/ui.js';

const initials = (name: string): string => name.replace(/[^A-Za-zÀ-ÿ ]/g, '').trim().charAt(0).toUpperCase() || '·';

function ReviewCard({ review, tiltKey }: { review: Review; tiltKey: string }) {
  return (
    <figure class="review" style={`--rot:${tilt(tiltKey, 0.9).toFixed(2)}deg`}>
      <div class="review__head">
        <span class="review__avatar" aria-hidden="true">{initials(review.author)}</span>
        <div><div class="review__author">{review.author}</div><div class="review__when">{review.relativeTime}</div></div>
      </div>
      <blockquote>{review.text}</blockquote>
      <figcaption class="review__head review__foot"><Stars rating={review.rating} /><span class="review__source">via Google Maps</span></figcaption>
    </figure>
  );
}

function Facts({ place }: { place: Place }) {
  return (
    <aside class="facts" aria-label={`Google Maps details for ${place.name}`}>
      <div class="facts__rating">
        <span class="facts__score">{place.rating.toFixed(1)}</span><Stars rating={place.rating} />
        <span class="facts__count">{compactNumber(place.reviewCount)} Google reviews</span>
      </div>
      <dl>
        <dt><Icon name="pin" /> Address</dt><dd>{place.address}</dd>
        <dt><Icon name="clock" /> Hours</dt><dd>{place.hours}</dd>
        <dt><Icon name="search" /> Price</dt><dd>{place.priceLevel}{place.priceNote ? ` · ${place.priceNote}` : ''}</dd>
        {place.fitScore !== undefined && <>
          <dt><Icon name="star" /> Fit score</dt>
          <dd><span class="fit-meter"><span class="fit-meter__bar"><span style={`width:${place.fitScore}%`} /></span><span class="mono">{place.fitScore}</span></span></dd>
        </>}
      </dl>
      <a class="btn btn--primary" href={mapsSearchUrl(place)} rel="noopener" target="_blank">Open in Google Maps <Icon name="external" /></a>
    </aside>
  );
}

function PlaceEntry({ place, i }: { place: Place; i: number }) {
  return (
    <section class="place reveal" id={place.id} aria-labelledby={`${place.id}-h`}>
      <div class="place__head">
        <span class="place__rank" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
        <div>
          <span class="place__category">{place.category}</span>
          <h2 id={`${place.id}-h`}>{i + 1}. {place.name}</h2>
          <div class="chips">{(place.attributes ?? []).map((a) => <span key={a} class="chip chip--ok"><Icon name="check" /> {a}</span>)}</div>
        </div>
      </div>
      <div class="place__grid">
        <figure class="place__photo tape" style={`--rot:${tilt(place.id, 1.8).toFixed(2)}deg;--tape-rot:${tilt(place.name, 6).toFixed(1)}deg`}>
          <img src={img(place.image ?? place.id, 800, 600)} alt={place.imageAlt ?? place.name} loading="lazy" width={800} height={600} />
          <figcaption>{place.caption ?? place.name}</figcaption>
        </figure>
        <Facts place={place} />
      </div>
      <div class="why">
        <h3><Icon name="lightbulb" /> Why it works {place.scenarioPhrase}</h3>
        {place.whyItFits.map((para) => <p key={para}>{para}</p>)}
        {place.tip && <div class="tip"><strong>tip</strong><span>{place.tip}</span></div>}
      </div>
      <div class="reviews">{place.reviews.map((r, j) => <ReviewCard key={j} review={r} tiltKey={`${place.id}-${j}`} />)}</div>
      {place.retrievedAt && <p class="attribution">Ratings, review count and excerpts: Google Maps, retrieved {place.retrievedAt}.</p>}
    </section>
  );
}

function CompareTable({ places }: { places: Place[] }) {
  return (
    <div class="compare-wrap">
      <table class="compare">
        <caption class="visually-hidden">Comparison of all places</caption>
        <thead><tr><th>#</th><th>Place</th><th>Google rating</th><th>Reviews</th><th>Price</th><th>Best for</th></tr></thead>
        <tbody>
          {places.map((p, i) => (
            <tr key={p.id}><td>{i + 1}</td><td><a href={`#${p.id}`}>{p.name}</a></td><td>{p.rating.toFixed(1)}★</td><td>{p.reviewCount}</td><td>{p.priceLevel}</td><td>{p.bestFor}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Method({ m, count }: { m: Methodology; count: number }) {
  return (
    <>
      <h2 id="method">How did we choose these {count} places?</h2>
      <p>{m.summary}</p>
      <div class="method">
        <div class="method__stat"><strong>{m.placesScanned}</strong><span>places scanned on Google Maps</span></div>
        <div class="method__stat"><strong>{m.reviewsRead.toLocaleString('en')}</strong><span>reviews analysed</span></div>
        <div class="method__stat"><strong>{m.minRating}+</strong><span>minimum rating</span></div>
        <div class="method__stat"><strong>{m.minReviews}+</strong><span>minimum reviews</span></div>
      </div>
      <ul class="signal-list">{m.signals.map((s) => <li key={s}><Icon name="check" /> {s}</li>)}</ul>
    </>
  );
}

function Hero({ article, taxonomy }: { article: BuiltArticle; taxonomy: Taxonomy }) {
  const { scenario, district } = ctxFor(article, taxonomy);
  return (
    <header class="article-hero">
      <div class="wrap article-hero__grid">
        <div>
          <div class="chips article-hero__chips">
            <ScenarioChip scenario={scenario} href={`/scenario/${scenario.slug}/`} />
            <a class="chip" href={`/district/${district.slug}/`}><Icon name="pin" /> {district.name}, {district.city}</a>
          </div>
          <h1>{article.title}</h1>
          <p class="article-hero__dek">{article.description}</p>
          <div class="byline">
            {article.author && <span><Icon name="user" /> {article.author}</span>}
            <span><Icon name="calendar" /> Updated <time dateTime={article.updatedAt}>{formatDate(article.updatedAt)}</time></span>
            {article.readingMinutes && <span><Icon name="clock" /> {article.readingMinutes} min read</span>}
          </div>
        </div>
        <div class="article-hero__art" aria-hidden="true">
          <div class="swatch" />
          <div class="photo"><img src={img(article.heroImage, 900, 720)} alt="" width={900} height={720} /></div>
          {article.heroCaption && <span class="caption">{article.heroCaption}</span>}
        </div>
      </div>
    </header>
  );
}

interface ArticlePageProps { article: BuiltArticle; taxonomy: Taxonomy; related: BuiltArticle[] }

export function ArticlePage({ article, taxonomy, related }: ArticlePageProps) {
  const { scenario, district } = ctxFor(article, taxonomy);
  const toc = [...article.places.map((p) => ({ id: p.id, label: p.name })), { id: 'compare', label: 'Side-by-side' }, { id: 'faq', label: 'FAQ' }];
  return (
    <>
      <Breadcrumbs items={[
        { name: 'Home', path: '/' },
        { name: `${district.name}, ${district.city}`, path: `/district/${district.slug}/` },
        { name: scenario.short, path: `/scenario/${scenario.slug}/` },
      ]} />
      <article>
        <Hero article={article} taxonomy={taxonomy} />
        <div class="wrap wrap--narrow">
          <section class="answer-box tape" aria-labelledby="quick-answer">
            <span class="answer-box__label" id="quick-answer"><Icon name="check" /> Quick answer</span>
            <p>{article.quickAnswer}</p>
            <ol>{article.places.map((p) => <li key={p.id}><span><a href={`#${p.id}`}>{p.name}</a> — {p.bestFor}</span></li>)}</ol>
          </section>
        </div>
        <div class="wrap layout">
          <div class="prose">
            {article.intro.map((para, i) => <p key={i} class={i === 0 ? 'lead' : undefined}>{para}</p>)}
            <Method m={article.methodology} count={article.places.length} />
            {article.places.map((p, i) => <PlaceEntry key={p.id} place={p} i={i} />)}
            <h2 id="compare">How do they compare side by side?</h2>
            <CompareTable places={article.places} />
            <h2 id="faq">Frequently asked questions</h2>
            <div class="faq">{article.faq.map((f, i) => <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div>
            <h2 id="closing">{article.closing.heading}</h2>
            {article.closing.body.map((para) => <p key={para}>{para}</p>)}
          </div>
          <div class="aside">
            <nav class="toc" aria-label="On this page"><h2>On this page</h2><ol>{toc.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.label}</a></li>)}</ol></nav>
            <div class="mini-map tape tape--corner"><h2>Where they are</h2><MiniMap places={article.places} /><p class="mini-map__note">all within a {article.methodology.walkRadius} walk</p></div>
          </div>
        </div>
      </article>
      {related.length > 0 && (
        <section class="related torn-top section--torn" aria-labelledby="related-h">
          <div class="wrap">
            <SectionHead eyebrow="Keep exploring" title="More situational guides" id="related-h" />
            <div class="feature-grid">{related.map((a, i) => <ArticleCard key={a.slug} article={a} ctx={ctxFor(a, taxonomy)} i={i} />)}</div>
          </div>
        </section>
      )}
    </>
  );
}
