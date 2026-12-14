// Mine situational keywords from competitor food sites into content/keywords.json.
//
//   npm run keywords -- theinfatuation.com eater.com            # dry run: prints the most it could cost
//   npm run keywords -- theinfatuation.com --limit 150 --go     # calls DataForSEO and merges the results
//   npm run keywords -- timeout.com --location uk --go
//
// Run by hand, rarely; review and commit the JSON. The cron never calls DataForSEO.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { LOCATIONS, MAX_ROWS_PER_TARGET, maxCost, mergeBank, mineKeywords, parseBank } from './keywords.js';

export const BANK_FILE = fileURLToPath(new URL('../content/keywords.json', import.meta.url));
const DEFAULT_LIMIT = 150;
const MAX_TARGETS = 5;

export interface MineArgs { targets: string[]; location: string; limit: number; go: boolean }

export function parseArgs(argv: readonly string[]): MineArgs {
  const flag = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const valued = new Set(['--limit', '--location']);
  const targets = argv.filter((a, i) => !a.startsWith('--') && !valued.has(argv[i - 1] ?? ''));
  const limit = Number(flag('--limit') ?? DEFAULT_LIMIT);
  const location = (flag('--location') ?? 'us').toLowerCase();
  if (!targets.length) throw new Error('give at least one competitor domain, e.g. theinfatuation.com');
  if (targets.length > MAX_TARGETS) throw new Error(`at most ${MAX_TARGETS} domains per run, to keep the cost small`);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS_PER_TARGET) throw new Error(`--limit must be 1-${MAX_ROWS_PER_TARGET}`);
  if (!LOCATIONS[location]) throw new Error(`--location must be one of ${Object.keys(LOCATIONS).join(', ')}`);
  return { targets, location, limit, go: argv.includes('--go') };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const ceiling = maxCost(args.targets.length, args.limit);
  console.log(`${args.targets.join(', ')} (${args.location}), up to ${args.limit} rows each: at most $${ceiling.toFixed(3)}`);
  if (!args.go) {
    console.log('Dry run. Add --go to call DataForSEO.');
    return;
  }
  const auth = process.env.DATAFORSEO_AUTH;
  if (!auth) throw new Error('DATAFORSEO_AUTH is not set (the API key from the DataForSEO dashboard)');
  const bank = parseBank(JSON.parse(await readFile(BANK_FILE, 'utf8').catch(() => '{}')));
  const { rows, cost } = await mineKeywords({ auth, targets: args.targets, location: args.location, limit: args.limit, log: console.log });
  const merged = mergeBank(bank, rows);
  await writeFile(BANK_FILE, `${JSON.stringify(merged, null, 2)}\n`);
  console.log(`Spent $${cost.toFixed(4)}. ${rows.length} keywords fetched; the bank now has ${merged.keywords.length}. Review and commit content/keywords.json.`);
  for (const r of rows.slice(0, 15)) console.log(`  ${String(r.volume).padStart(6)}  ${r.scenario.padEnd(15)} ${r.keyword}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
