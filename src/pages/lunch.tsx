// "Lunch in my city" pages: an index of cities and one post per city with its TikTok videos.
import { type LunchCity, type LunchVideo, LUNCH_PATH, embedUrl, lunchPath, lunchTitle, spotsIn, totalViews } from '../lib/lunch.js';
import { compactNumber, formatDate, plural } from '../lib/util.js';
import { Breadcrumbs, Icon, type Crumb } from '../components/ui.js';

const HOME: Crumb = { name: 'Home', path: '/' };
export const lunchIndexCrumbs: Crumb[] = [HOME, { name: 'Lunch in my city', path: LUNCH_PATH }];
export const lunchCityCrumbs = (c: LunchCity): Crumb[] => [...lunchIndexCrumbs, { name: c.city, path: lunchPath(c) }];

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

function OtherCities({ cities, current }: { cities: LunchCity[]; current: string }) {
  const others = cities.filter((c) => c.slug !== current);
  if (!others.length) return null;
  return (
    <nav class="wrap section-pad lunch-others" aria-label="Lunch in other cities">
      <h2>Lunch in other cities</h2>
      <div class="chips">{others.map((c) => <a key={c.slug} class="chip" href={lunchPath(c)}>{c.city}</a>)}</div>
    </nav>
  );
}

export function LunchCityPage({ city, cities }: { city: LunchCity; cities: LunchCity[] }) {
  const spots = spotsIn(city);
  return (
    <>
      <Breadcrumbs items={lunchCityCrumbs(city)} />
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
      <aside class="wrap lunch-note">
        <p>These videos were found by searching TikTok for “{city.query}” and are shown with TikTok’s own player; every video belongs to its creator. We haven’t visited these places ourselves, so check opening hours before you go.</p>
      </aside>
      <OtherCities cities={cities} current={city.slug} />
    </>
  );
}

export function LunchIndexPage({ cities }: { cities: LunchCity[] }) {
  return (
    <>
      <Breadcrumbs items={lunchIndexCrumbs} />
      <header class="hub-hero wrap">
        <span class="eyebrow">#lunchinmycity</span>
        <h1>Lunch in my city</h1>
        <p class="hub-hero__lede">“Lunch in my city” is the TikTok trend where people film where they actually eat at midday. We collected the best of it, city by city: {cities.length} {cities.length === 1 ? 'city' : 'cities'} so far.</p>
      </header>
      <div class="wrap hub-grid section-pad">
        {cities.map((c) => (
          <a key={c.slug} class="card lunch-card" href={lunchPath(c)}>
            <div class="card__body">
              <span class="mono card__meta">{c.country}</span>
              <h2 class="card__title">{lunchTitle(c)}</h2>
              <p class="card__dek">{c.description}</p>
              <span class="mono card__meta">{plural(c.videos.length, 'video')} · {compactNumber(totalViews(c))} views</span>
            </div>
          </a>
        ))}
      </div>
    </>
  );
}
