// Dated occasions people plan meals around. The dates are computed here, not left to the model, so a
// seasonal guide is always planned early enough to be indexed and never written after the day.
import type { Topic } from '../src/types/content.js';

export interface Occasion {
  slug: string;
  name: string;
  /** Situations (content/taxonomy.json) that make sense for it. */
  scenarios: readonly string[];
  /** ISO country codes where people eat out for it; omitted means anywhere. */
  countries?: readonly string[];
  /** Extra Maps search, so the guide is not just the year-round list again. */
  query: string;
  /** YYYY-MM-DD in that year, or undefined when unknown. */
  dateIn: (year: number) => string | undefined;
}

export interface UpcomingOccasion extends Occasion { date: string }

const DAY_MS = 86_400_000;
const fixed = (monthDay: string) => (year: number): string => `${year}-${monthDay}`;

/** Fourth Thursday of November. */
const thanksgiving = (year: number): string => {
  const firstWeekday = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  return `${year}-11-${22 + ((4 - firstWeekday + 7) % 7)}`;
};

// A table on purpose: Node's built-in Chinese calendar is a day late for 2027.
const LUNAR_NEW_YEAR: Readonly<Record<number, string>> = {
  2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03',
  2031: '2031-01-23', 2032: '2032-02-11', 2033: '2033-01-31', 2034: '2034-02-19', 2035: '2035-02-08',
};

export const OCCASIONS: readonly Occasion[] = [
  {
    slug: 'lunar-new-year', name: 'Lunar New Year', scenarios: ['late-night', 'first-date', 'solo-dining'],
    countries: ['CN', 'HK', 'TW', 'SG', 'MY', 'VN', 'KR', 'US', 'CA', 'GB', 'AU', 'NZ'],
    query: 'Chinese, Vietnamese and Korean restaurants in {district}, {city} for a Lunar New Year meal', dateIn: (y) => LUNAR_NEW_YEAR[y],
  },
  {
    slug: 'valentines-day', name: "Valentine's Day", scenarios: ['first-date', 'solo-dining', 'late-night'],
    query: "romantic restaurants and wine bars in {district}, {city} for a Valentine's Day dinner", dateIn: fixed('02-14'),
  },
  {
    slug: 'st-patricks-day', name: "St. Patrick's Day", scenarios: ['late-night'], countries: ['IE', 'GB', 'US', 'CA', 'AU', 'NZ'],
    query: "Irish pubs and bars with food in {district}, {city} for St. Patrick's Day", dateIn: fixed('03-17'),
  },
  {
    slug: 'halloween', name: 'Halloween', scenarios: ['late-night', 'first-date'], countries: ['US', 'CA', 'GB', 'IE', 'AU', 'NZ', 'JP'],
    query: 'atmospheric bars and late kitchens in {district}, {city} for Halloween night', dateIn: fixed('10-31'),
  },
  {
    slug: 'thanksgiving', name: 'Thanksgiving', scenarios: ['solo-dining', 'late-night'], countries: ['US'],
    query: 'comforting American restaurants in {district}, {city} for Thanksgiving week', dateIn: thanksgiving,
  },
  {
    slug: 'christmas', name: 'Christmas', scenarios: ['first-date', 'rainy-day', 'solo-dining', 'late-night'],
    query: 'cozy, festive restaurants and cafes in {district}, {city} for the Christmas season', dateIn: fixed('12-25'),
  },
  {
    slug: 'new-years-eve', name: "New Year's Eve", scenarios: ['late-night', 'first-date'],
    query: "lively restaurants and bars in {district}, {city} for New Year's Eve", dateIn: fixed('12-31'),
  },
];

export const findOccasion = (slug: string | undefined): Occasion | undefined => OCCASIONS.find((o) => o.slug === slug);

/** Later than this, a new page is unlikely to be indexed in time; earlier, few people are searching yet. */
const MIN_LEAD_DAYS = 10;
const MAX_LEAD_DAYS = 60;
/** Guides per occasion per year, so one holiday never takes over the site. */
const MAX_GUIDES = 12;
/** Most occasion topics taken from one scout run. */
export const OCCASIONS_PER_RUN = 2;

export function upcomingOccasions(today: string): UpcomingOccasion[] {
  const now = Date.parse(`${today}T00:00:00Z`);
  const year = Number(today.slice(0, 4));
  return OCCASIONS
    .flatMap((o) => [year, year + 1].flatMap((y) => {
      const date = o.dateIn(y);
      return date ? [{ ...o, date }] : [];
    }))
    .filter(({ date }) => {
      const days = (Date.parse(`${date}T00:00:00Z`) - now) / DAY_MS;
      return days >= MIN_LEAD_DAYS && days <= MAX_LEAD_DAYS;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Upcoming occasions with room for a full run's worth more, given every topic planned so far (written or not). */
export const openOccasions = (today: string, planned: readonly Topic[]): UpcomingOccasion[] =>
  upcomingOccasions(today).filter((o) => planned.filter((t) => t.occasion === o.slug && t.occasionDate === o.date).length + OCCASIONS_PER_RUN <= MAX_GUIDES);
