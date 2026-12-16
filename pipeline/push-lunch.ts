// Uploads "Lunch in my city" posts from a local folder to Vercel Blob.
//   npm run lunch:push -- <folder>
// Every file is validated first; nothing is uploaded if any file is invalid.
// The site shows the posts after the next deploy (pass --deploy to call the Deploy Hook).
import { resolve } from 'node:path';
import { readLunchDir, validateLunchCity, type LunchCity } from '../src/lib/lunch.js';
import { saveLunchBlob } from './lunch-store.js';
import { triggerDeploy } from './store.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith('--'));
  if (!dir) throw new Error('usage: npm run lunch:push -- <folder> [--deploy]');
  const { items, errors } = await readLunchDir(resolve(dir));
  const invalid = items.flatMap((item) => {
    const e = validateLunchCity(item);
    return e.length ? [`${(item as { slug?: string })?.slug ?? '?'}: ${e.join('; ')}`] : [];
  });
  if (errors.length || invalid.length) throw new Error(`not uploading, fix these first:\n${[...errors, ...invalid].join('\n')}`);
  for (const city of items as LunchCity[]) {
    await saveLunchBlob(city);
    process.stdout.write(`uploaded lunch-in-my-city/${city.slug}.json (${city.videos.length} videos)\n`);
  }
  if (args.includes('--deploy')) process.stdout.write(`deploy: ${JSON.stringify(await triggerDeploy(process.env.VERCEL_DEPLOY_HOOK_URL))}\n`);
}

main().catch((err: unknown) => { process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`); process.exitCode = 1; });
