// "Lunch in my city" guides: one per city, built from TikTok videos, filed under the city like any guide.
import { type LunchCity, type LunchSpot, type LunchVideo, embedUrl, looseVideos, lunchPath, lunchTitle, spotsIn, totalViews } from '../lib/lunch.js';
import { citySlug } from '../lib/places.js';
import { cityCrumbs } from '../lib/seo.js';
import { compactNumber, formatDate, img, plural, tilt } from '../lib/util.js';
import { Breadcrumbs, Icon, MiniMap, type Crumb } from '../components/ui.js';
import { Facts, PhotoCredit, ReviewCard } from './article.js';

export const lunchCrumbs = (c: LunchCity): Crumb[] =>
  [...cityCrumbs({ slug: citySlug(c), name: c.city }), { name: lunchTitle(c), path: lunchPath(c) }];

const label = (v: LunchVideo): string => v.spot ?? `@${v.author}`;

function VideoEntry({ video, i, city }: { video: LunchVideo; i: number; city: string }) {
  return (
    <section class="tt reveal" id={`v-${video.id}`} aria-labelledby={`v-${video.id}-h`}>
      <div class="tt__frame">
        <iframe
          src={embedUrl(video)}
          title={`TikTok by @${video.author}: ${label(video)}, ${city}`}
          loading="lazy"
          allow="encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          referrerpolicy="strict-origin-when-cross-origin"
        />
      </div>
      <div class="tt__body">
        <span class="place__rank" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
        <h2 id={`v-${video.id}-h`}>{label(video)}</h2>
        {video.neighbourhood && <p class="tt__where"><Icon name="pin" /> {video.neighbourhood}, {city}</p>}
        <p>{video.note}</p>
        <p class="mono tt__meta">
          <a href={`https://www.tiktok.com/@${video.author}`} rel="noopener" target="_blank">{video.authorName} (@{video.author})</a>
          {' · '}{compactNumber(video.views)} views · {compactNumber(video.likes)} likes · {formatDate(video.postedAt.slice(0, 10))}
        </p>
        <a class="btn btn--ghost" href={video.url} rel="noopener" target="_blank">Watch on TikTok <Icon name="external" /></a>
      </div>
    </section>
  );
}

/** More lunch articles in the same city, then one link per other city (its general article first). */
function OtherCities({ cities, current }: { cities: LunchCity[]; current: LunchCity }) {
  const here = citySlug(current);
  const sameCity = cities.filter((c) => c.slug !== current.slug && citySlug(c) === here);
  const firstPerCity = new Map<string, LunchCity>();
  for (const c of cities) {
    const prev = firstPerCity.get(citySlug(c));
    if (citySlug(c) !== here && (!prev || (prev.angle && !c.angle))) firstPerCity.set(citySlug(c), c);
  }
  const otherCities = [...firstPerCity.values()].sort((a, b) => a.city.localeCompare(b.city));
  if (!sameCity.length && !otherCities.length) return null;
  return (
    <nav class="wrap section-pad lunch-others" aria-label="More lunch guides">
      {sameCity.length > 0 && <>
        <h2>More lunch in {current.city}</h2>
        <div class="chips">{sameCity.map((c) => <a key={c.slug} class="chip" href={lunchPath(c)}>{c.angle ?? lunchTitle(c)}</a>)}</div>
      </>}
      {otherCities.length > 0 && <>
        <h2>Lunch in other cities</h2>
        <div class="chips">{otherCities.map((c) => <a key={c.slug} class="chip" href={lunchPath(c)}>{c.city}</a>)}</div>
      </>}
    </nav>
  );
}

/** A video under a restaurant's write-up: the player, who made it, and a link out. */
function SpotVideo({ video, city }: { video: LunchVideo; city: string }) {
  return (
    <figure class="tt tt--inline">
      <div class="tt__frame">
        <iframe src={embedUrl(video)} title={`TikTok by @${video.author}: ${label(video)}, ${city}`} loading="lazy"
          allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerpolicy="strict-origin-when-cross-origin" />
      </div>
      <figcaption class="tt__body">
        <p>{video.note}</p>
        <p class="mono tt__meta">
          <a href={`https://www.tiktok.com/@${video.author}`} rel="noopener" target="_blank">@{video.author}</a>
          {' · '}{compactNumber(video.views)} views · {formatDate(video.postedAt.slice(0, 10))}
        </p>
        <a class="btn btn--ghost" href={video.url} rel="noopener" target="_blank">Watch on TikTok <Icon name="external" /></a>
      </figcaption>
    </figure>
  );
}

function SpotEntry({ spot, i, city, videos }: { spot: LunchSpot; i: number; city: LunchCity; videos: LunchVideo[] }) {
  return (
    <section class="place reveal" id={spot.id} aria-labelledby={`${spot.id}-h`}>
      <div class="place__head">
        <span class="place__rank" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
        <div>
          <span class="place__category">{spot.category}</span>
          <h2 id={`${spot.id}-h`}>{i + 1}. {spot.name}</h2>
          <p class="place__best">{spot.bestFor}</p>
        </div>
      </div>
      <div class="place__grid">
        <figure class="place__photo tape" style={`--rot:${tilt(spot.id, 1.8).toFixed(2)}deg;--tape-rot:${tilt(spot.name, 6).toFixed(1)}deg`}>
          <img src={spot.photoSrc ?? img(spot.id, 800, 600)} alt={spot.name} loading="lazy" width={800} height={600} />
          <figcaption>{spot.name}{spot.photoSrc && <PhotoCredit credit={spot.photoAuthor} />}</figcaption>
        </figure>
        <Facts place={spot} />
      </div>
      <div class="why">
        <h3><Icon name="lightbulb" /> Why it's on the list</h3>
        {spot.summary.map((para) => <p key={para}>{para}</p>)}
      </div>
      {videos.map((v) => <SpotVideo key={v.id} video={v} city={city.city} />)}
      {spot.reviews.length > 0 && <div class="reviews">{spot.reviews.map((r, j) => <ReviewCard key={j} review={r} tiltKey={`${spot.id}-${j}`} />)}</div>}
    </section>
  );
}

function CreditNote({ city }: { city: LunchCity }) {
  return (
    <p class="lunch-note">
      Videos were found by searching TikTok for “{city.query}” and are shown with TikTok’s own player; every video belongs to its creator.
      Ratings, hours and reviews are from Google Maps{city.updatedAt ? `, checked ${formatDate(city.updatedAt)}` : ''}. We haven’t eaten at these places ourselves, so check opening hours before you go.
    </p>
  );
}

/** The full article: quick answer, one section per restaurant with Google Maps facts, the rest of the videos, FAQ. */
function LunchArticle({ city, spots }: { city: LunchCity; spots: LunchSpot[] }) {
  const rest = looseVideos(city);
  // A video that names two restaurants plays once, under the first.
  const firstSpot = new Map<string, string>();
  for (const s of spots) for (const id of s.videoIds) if (!firstSpot.has(id)) firstSpot.set(id, s.id);
  const hero = spots.find((s) => s.photoSrc);
  const toc = [
    ...spots.map((s) => ({ id: s.id, label: s.name })),
    ...(rest.length ? [{ id: 'more-videos', label: 'More lunch videos' }] : []),
    ...(city.faq?.length ? [{ id: 'faq', label: 'FAQ' }] : []),
  ];
  return (
    <article>
      <header class="article-hero">
        <div class="wrap article-hero__grid">
          <div>
            <div class="chips article-hero__chips">
              <span class="chip">#lunchinmycity</span>
              <a class="chip" href={`/city/${citySlug(city)}/`}><Icon name="pin" /> {city.city}, {city.country}</a>
            </div>
            <h1>{lunchTitle(city)}</h1>
            <p class="article-hero__dek">{city.description}</p>
            <div class="byline">
              <span><Icon name="calendar" /> Updated <time dateTime={city.updatedAt ?? city.fetchedAt}>{formatDate(city.updatedAt ?? city.fetchedAt)}</time></span>
              <span><Icon name="star" /> {plural(city.videos.length, 'TikTok video')} · {compactNumber(totalViews(city))} views</span>
            </div>
          </div>
          {hero && (
            <div class="article-hero__art" aria-hidden="true">
              <div class="swatch" />
              <div class="photo"><img src={hero.photoSrc} alt="" width={900} height={720} fetchpriority="high" /></div>
              <span class="caption">{hero.name}</span>
              {hero.photoAuthor && <span class="photo-credit">Photo: {hero.photoAuthor.name}</span>}
            </div>
          )}
        </div>
      </header>
      {city.quickAnswer && (
        <div class="wrap wrap--narrow">
          <section class="answer-box tape" aria-labelledby="quick-answer">
            <span class="answer-box__label" id="quick-answer"><Icon name="check" /> Quick answer</span>
            <p>{city.quickAnswer}</p>
            <ol>{spots.map((s) => <li key={s.id}><span><a href={`#${s.id}`}>{s.name}</a> — {s.bestFor}</span></li>)}</ol>
          </section>
        </div>
      )}
      <div class="wrap layout">
        <div class="prose">
          {city.intro.map((para, i) => <p key={i} class={i === 0 ? 'lead' : undefined}>{para}</p>)}
          {spots.map((s, i) => <SpotEntry key={s.id} spot={s} i={i} city={city} videos={city.videos.filter((v) => firstSpot.get(v.id) === s.id)} />)}
          {rest.length > 0 && <>
            <h2 id="more-videos">More lunch videos from {city.city}</h2>
            <div class="tt-list">{rest.map((v, i) => <VideoEntry key={v.id} video={v} i={i} city={city.city} />)}</div>
          </>}
          {city.faq?.length ? <>
            <h2 id="faq">Frequently asked questions</h2>
            <div class="faq">{city.faq.map((f, i) => <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div>
          </> : null}
          {city.closing && <>
            <h2 id="closing">{city.closing.heading}</h2>
            {city.closing.body.map((para) => <p key={para}>{para}</p>)}
          </>}
          <CreditNote city={city} />
        </div>
        <div class="aside">
          <nav class="toc" aria-label="On this page"><h2>On this page</h2><ol>{toc.map((t) => <li key={t.id}><a href={`#${t.id}`}>{t.label}</a></li>)}</ol></nav>
          {spots.length > 1 && <div class="mini-map tape tape--corner"><h2>Where they are</h2><MiniMap places={spots} /></div>}
        </div>
      </div>
    </article>
  );
}

/** Posts not yet enriched with Google Maps: the videos in order. */
function VideoList({ city }: { city: LunchCity }) {
  const spots = spotsIn(city);
  return (
    <>
      <header class="hub-hero wrap">
        <Icon name="pin" />
        <span class="eyebrow hub-hero__eyebrow">#lunchinmycity · {city.country}</span>
        <h1>{lunchTitle(city)}</h1>
        {city.intro.map((p, i) => <p key={i} class={i === 0 ? 'hub-hero__lede' : undefined}>{p}</p>)}
        <p class="mono tt__summary">
          {plural(city.videos.length, 'video')} · {compactNumber(totalViews(city))} views combined · gathered {formatDate(city.fetchedAt)}
        </p>
        {spots.length > 0 && <p class="tt__spots"><strong>Spots in this post:</strong> {spots.join(', ')}</p>}
      </header>
      <div class="wrap tt-list">
        {city.videos.map((v, i) => <VideoEntry key={v.id} video={v} i={i} city={city.city} />)}
      </div>
      <aside class="wrap"><CreditNote city={city} /></aside>
    </>
  );
}

export function LunchCityPage({ city, cities }: { city: LunchCity; cities: LunchCity[] }) {
  return (
    <>
      <Breadcrumbs items={lunchCrumbs(city)} />
      {city.spots?.length ? <LunchArticle city={city} spots={city.spots} /> : <VideoList city={city} />}
      <OtherCities cities={cities} current={city} />
    </>
  );
}

/** The lunch guide as a card on its city's page. */
export function LunchCard({ city }: { city: LunchCity }) {
  return (
    <a class="card lunch-card" href={lunchPath(city)}>
      <div class="card__body">
        <span class="mono card__meta">#lunchinmycity · TikTok</span>
        <h3 class="card__title">{lunchTitle(city)}</h3>
        <p class="card__dek">{city.description}</p>
        <span class="mono card__meta">{plural(city.videos.length, 'video')} · {compactNumber(totalViews(city))} views</span>
      </div>
    </a>
  );
}
