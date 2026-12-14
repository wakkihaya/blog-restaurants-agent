// City + situation pickers. On the home page it is a plain GET form to /guides/ (works without JS);
// on /guides/ the same fields filter the page in place.
import type { City, Scenario } from '../types/content.js';
import { Icon } from './ui.js';

interface FinderProps {
  cities: City[];
  scenarios: Scenario[];
  /** 'jump' submits to /guides/; 'filter' adds search + district and filters in place. */
  mode: 'jump' | 'filter';
}

const CitySelect = ({ cities }: { cities: City[] }) => (
  <label class="finder__field">
    <span>City</span>
    <select name="city">
      <option value="">Any city</option>
      {cities.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
    </select>
  </label>
);

const DistrictSelect = ({ cities }: { cities: City[] }) => (
  <label class="finder__field">
    <span>Neighbourhood</span>
    <select name="district">
      <option value="">Any neighbourhood</option>
      {cities.flatMap((c) => c.districts.map((d) => (
        <option key={d.slug} value={d.slug} data-city={c.slug}>{d.name} · {c.name}</option>
      )))}
    </select>
  </label>
);

const SituationChips = ({ scenarios }: { scenarios: Scenario[] }) => (
  <fieldset class="finder__field finder__field--chips">
    <legend>Situation</legend>
    <div class="chips">
      <label class="chip chip--toggle"><input type="radio" name="scenario" value="" checked /> Any</label>
      {scenarios.map((s) => (
        <label key={s.slug} class="chip chip--toggle"><input type="radio" name="scenario" value={s.slug} /> <Icon name={s.icon} /> {s.short}</label>
      ))}
    </div>
  </fieldset>
);

export function Finder({ cities, scenarios, mode }: FinderProps) {
  if (mode === 'jump') {
    return (
      <form class="finder finder--jump tape" action="/guides/" method="get" role="search" aria-label="Find a guide">
        <CitySelect cities={cities} />
        <label class="finder__field">
          <span>Situation</span>
          <select name="scenario">
            <option value="">Any situation</option>
            {scenarios.map((s) => <option key={s.slug} value={s.slug}>{s.label}</option>)}
          </select>
        </label>
        <button class="btn btn--primary finder__go" type="submit">Show guides <Icon name="arrow" /></button>
      </form>
    );
  }
  return (
    <form class="finder tape" role="search" aria-label="Filter guides" data-finder>
      <label class="finder__field finder__field--q">
        <span>Search places</span>
        <span class="finder__input"><Icon name="search" /><input type="search" name="q" placeholder="Café, dish, street, neighbourhood…" autoComplete="off" /></span>
      </label>
      <CitySelect cities={cities} />
      <DistrictSelect cities={cities} />
      <SituationChips scenarios={scenarios} />
    </form>
  );
}
