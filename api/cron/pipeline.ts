// Vercel Cron entry point: GET /api/cron/pipeline (schedule in vercel.json).
// Vercel sends "Authorization: Bearer $CRON_SECRET" on cron invocations.
import { createCronHandler } from '../../pipeline/cron.js';

const handler = createCronHandler();
export function GET(request: Request): Promise<Response> {
  return handler(request);
}
