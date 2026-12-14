// The share card (1200x630) drawn by /api/og: torn-paper collage in the site's palette.
// Built as plain element objects so it needs no React; satori renders them.

export interface CardContent {
  title: string;
  eyebrow: string;
  chip?: string;
  /** Short-lived Google photo URL, fetched by satori while rendering. */
  photo?: string | null;
  domain: string;
}

export interface El { type: string; props: Record<string, unknown> & { style?: Record<string, unknown>; children?: unknown } }
const h = (type: string, style: Record<string, unknown>, ...children: unknown[]): El =>
  ({ type, props: { style: { display: 'flex', ...style }, children: children.length === 1 ? children[0] : children } });

// Latin-ext faces are loaded under their own names; satori falls back along this list for letters like ć and ł.
const SERIF = 'Baskerville, BaskervilleExt';
const MONO = 'Mono, MonoExt';

export const COLORS = { line: 'rgba(44,44,44,0.16)', paper: '#F5F0E8', torn: '#FAFAF5', charcoal: '#2C2C2C', red: '#D94F4F', kraft: '#B5854B', tape: '#E8D5A0', muted: '#6B6459' };

/** Longer titles get smaller type so every card stays within three lines. */
export const titleSize = (title: string, wide: boolean): number => {
  const n = title.length * (wide ? 0.72 : 1);
  return n <= 28 ? 72 : n <= 44 ? 62 : n <= 60 ? 54 : 46;
};

function photoPanel(photo: string): El {
  return h('div', { position: 'absolute', right: 70, top: 58, width: 420, height: 500, transform: 'rotate(2.5deg)', flexDirection: 'column' },
    h('div', { width: 420, height: 500, padding: 16, paddingBottom: 56, background: COLORS.torn, boxShadow: '0 18px 40px rgba(44,44,44,0.28)', flexDirection: 'column' },
      { type: 'img', props: { src: photo, width: 388, height: 428, style: { width: 388, height: 428, objectFit: 'cover' } } }),
    h('div', { position: 'absolute', top: -18, left: 140, width: 150, height: 40, background: COLORS.tape, opacity: 0.85, transform: 'rotate(-4deg)' }),
  );
}

export function shareCard({ title, eyebrow, chip, photo, domain }: CardContent): El {
  const wide = !photo;
  return h('div', { width: 1200, height: 630, background: COLORS.paper, position: 'relative', fontFamily: SERIF },
    // Kraft strip along the left edge, like the site header.
    h('div', { position: 'absolute', left: 0, top: 0, bottom: 0, width: 18, background: COLORS.kraft }),
    h('div', { flexDirection: 'column', justifyContent: 'space-between', padding: '64px 0 56px 86px', width: wide ? 1080 : 640, height: 630 },
      h('div', { flexDirection: 'column' },
        h('div', { alignItems: 'center', fontFamily: MONO, fontSize: 22, letterSpacing: 3, color: COLORS.red, textTransform: 'uppercase' },
          h('div', { width: 14, height: 14, borderRadius: 7, background: COLORS.red, marginRight: 14 }), eyebrow),
        h('div', { marginTop: 26, fontSize: titleSize(title, wide), fontWeight: 700, lineHeight: 1.14, color: COLORS.charcoal, letterSpacing: -0.5 }, title),
        chip ? h('div', { marginTop: 30 },
          h('div', { padding: '10px 24px', borderRadius: 999, background: COLORS.charcoal, color: COLORS.torn, fontFamily: MONO, fontSize: 22 }, chip)) : h('div', {}),
      ),
      h('div', { flexDirection: 'column', borderTop: `2px solid ${COLORS.line}`, paddingTop: 22, width: wide ? 1000 : 500 },
        h('div', { alignItems: 'baseline', justifyContent: 'space-between' },
          h('div', { fontSize: 34, fontWeight: 700, color: COLORS.charcoal }, 'Local Eatery'),
          h('div', { fontFamily: MONO, fontSize: 19, color: COLORS.muted }, domain)),
        h('div', { fontFamily: 'Hand', fontSize: 30, color: COLORS.kraft, marginTop: 2 }, 'field notes for specific moments')),
    ),
    photo ? photoPanel(photo) : h('div', { position: 'absolute', right: -120, top: -150, width: 300, height: 300, borderRadius: 150, background: COLORS.red, opacity: 0.12 }),
  );
}
