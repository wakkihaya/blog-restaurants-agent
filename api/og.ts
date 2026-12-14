// GET /api/og?t=&e=&c=&p=&n=&s= -> 1200x630 PNG share card. See pipeline/og.ts.
import { createOgHandler } from '../pipeline/og.js';

const handler = createOgHandler();
export const GET = (request: Request): Promise<Response> => handler(request);
