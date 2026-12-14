// Shared helpers for the Vercel function handlers.
import { timingSafeEqual } from 'node:crypto';

export const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Constant-time bearer check. A missing secret always refuses, so nothing runs unauthenticated.
export function isAuthorized(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const got = Buffer.from(request.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

// Error text for an already-authorized caller: first line only, with anything key-shaped removed.
const SECRET_SHAPES = /(AIza[\w-]{20,}|sk-ant-[\w-]+|github_pat_\w+|gh[pousr]_\w+|vercel_blob_rw_\w+|Bearer\s+\S+)/g;

const messageOf = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) return String(err.message);
  return String(err);
};

export const safeError = (err: unknown): string =>
  messageOf(err).split('\n')[0].replace(SECRET_SHAPES, '[redacted]').slice(0, 300);
