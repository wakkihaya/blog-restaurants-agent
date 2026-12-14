import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isGtmId, gtmHeadScript, gtmNoscriptSrc } from '../src/lib/analytics.js';

test('isGtmId accepts container IDs and rejects anything else', () => {
  assert.equal(isGtmId('GTM-MTPKDMQX'), true);
  assert.equal(isGtmId('G-ABC123'), false);
  assert.equal(isGtmId('GTM-'), false);
  assert.equal(isGtmId("GTM-X');alert(1)//"), false);
  assert.equal(isGtmId(undefined), false);
});

test('gtmHeadScript loads gtm.js for the container and records gtm.start', () => {
  const code = gtmHeadScript('GTM-MTPKDMQX');
  assert.match(code, /'gtm\.start'/);
  assert.match(code, /googletagmanager\.com\/gtm\.js\?id='\+i/);
  assert.match(code, /'GTM-MTPKDMQX'/);
});

test('gtmHeadScript refuses an invalid ID instead of injecting it', () => {
  assert.throws(() => gtmHeadScript("GTM-X');alert(1)//"), /Invalid Google Tag Manager ID/);
});

test('gtmNoscriptSrc points at the ns.html fallback', () => {
  assert.equal(gtmNoscriptSrc('GTM-MTPKDMQX'), 'https://www.googletagmanager.com/ns.html?id=GTM-MTPKDMQX');
});
