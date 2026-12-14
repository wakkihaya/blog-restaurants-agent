// GET /api/photo?p=<placeId>&n=<photoName>&w=<width>&s=<signature> -> redirect to the place's Google photo.
import { createPhotoHandler } from '../pipeline/photo.js';

const handler = createPhotoHandler();
export const GET = (request: Request): Promise<Response> => handler(request);
