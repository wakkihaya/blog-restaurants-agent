// Upload and list "Lunch in my city" posts in Blob. See pipeline/lunch-api.ts.
import { createLunchHandler } from '../pipeline/lunch-api.js';

const handler = createLunchHandler();
export const GET = (request: Request): Promise<Response> => handler(request);
export const POST = (request: Request): Promise<Response> => handler(request);
