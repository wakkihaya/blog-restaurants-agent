// Google Tag Manager snippet (head script + noscript fallback), per Google's install instructions.
// The container ID comes from site.config.json and is validated before it is written into a <script>.
const GTM_ID = /^GTM-[A-Z0-9]{4,12}$/;

export const isGtmId = (id: unknown): id is string => typeof id === 'string' && GTM_ID.test(id);

function assertGtmId(id: string): void {
  if (!isGtmId(id)) throw new Error(`Invalid Google Tag Manager ID: ${JSON.stringify(id)}`);
}

export function gtmHeadScript(id: string): string {
  assertGtmId(id);
  return `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});`
    + `var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';`
    + `j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);`
    + `})(window,document,'script','dataLayer','${id}');`;
}

export function gtmNoscriptSrc(id: string): string {
  assertGtmId(id);
  return `https://www.googletagmanager.com/ns.html?id=${id}`;
}
