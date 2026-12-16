// Uploads "Lunch in my city" posts from a local folder to Vercel Blob, through the site's /api/lunch.
//   npm run lunch:push -- <folder> [--site https://localeatery.food] [--deploy] [--prune]
// --prune removes posts from Blob that are not in the folder.
// Every file is checked here and again by the endpoint; nothing is saved if any file is invalid.
// Auth: ADMIN_SECRET, or CRON_SECRET, from .env. The Blob store only trusts the deployment itself,
// so uploads go through the live site rather than straight to Blob.
import { resolve } from 'node:path';
import { readLunchDir } from '../src/lib/lunch.js';
import { lunchBatchErrors } from './lunch-api.js';
import siteConfig from '../site.config.json' with { type: 'json' };

const flag = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--site');
  if (!dir) throw new Error('usage: npm run lunch:push -- <folder> [--site <url>] [--deploy]');
  const secret = process.env.ADMIN_SECRET || process.env.CRON_SECRET;
  if (!secret) throw new Error('set ADMIN_SECRET or CRON_SECRET in .env');
  const { items, errors } = await readLunchDir(resolve(dir));
  const problems = [...errors, ...lunchBatchErrors(items)];
  if (problems.length) throw new Error(`not uploading, fix these first:\n${problems.join('\n')}`);
  const query = new URLSearchParams([...(args.includes('--deploy') ? [['deploy', '1']] : []), ...(args.includes('--prune') ? [['prune', '1']] : [])]);
  const url = new URL(`/api/lunch${query.size ? `?${query}` : ''}`, flag(args, '--site') ?? siteConfig.url);
  const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify(items) });
  const body = await res.text();
  if (!res.ok) throw new Error(`upload failed with HTTP ${res.status}: ${body}`);
  process.stdout.write(`${body}\n`);
}

main().catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`); process.exitCode = 1; });
