// Run records for the cron jobs (GET /api/runs?limit=N). See pipeline/runs.ts.
import { createRunsHandler } from '../pipeline/runs.js';

const handler = createRunsHandler();
export const GET = (request: Request): Promise<Response> => handler(request);
