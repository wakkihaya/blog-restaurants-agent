// Pending-draft review (only used when AUTO_PUBLISH=0). See pipeline/drafts.ts.
import { createDraftsHandler } from '../pipeline/drafts.js';

const handler = createDraftsHandler();
export const GET = (request: Request): Promise<Response> => handler(request);
export const POST = (request: Request): Promise<Response> => handler(request);
export const DELETE = (request: Request): Promise<Response> => handler(request);
