// Vercel Cron entry point: GET /api/cron/plan (schedule in vercel.json).
// Tops up the editorial plan with search-scouted topics before the day's writing runs.
import { createPlanHandler } from '../../pipeline/cron.js';

const handler = createPlanHandler();
export function GET(request: Request): Promise<Response> {
  return handler(request);
}
