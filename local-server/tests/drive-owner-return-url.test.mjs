import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeApplicationOrigin, permittedReturnOrigin, driveConsentReturnUrl} from '../drive-owner-return-url.mjs';

const allowed = new Set(['https://company.example','https://another.example','http://localhost:3000']);
test('only configured application origins can receive a Google consent redirect',()=>{
  assert.equal(normalizeApplicationOrigin('https://company.example'),'https://company.example');
  assert.equal(normalizeApplicationOrigin('http://evil.example'),null);
  assert.equal(normalizeApplicationOrigin('https://company.example/redirect'),null);
  assert.equal(normalizeApplicationOrigin('https://company.example@evil.example'),null);
  assert.equal(permittedReturnOrigin('https://evil.example',allowed),null);
  assert.equal(permittedReturnOrigin('https://company.example',allowed),'https://company.example');
  assert.equal(permittedReturnOrigin('http://localhost:3000',allowed),'http://localhost:3000');
});
test('approval returns to the approved app where the manager started, not a hardcoded company',()=>{
  const destination = driveConsentReturnUrl({
    requestedOrigin:'https://another.example',allowedOrigins:allowed,result:'ok'
  });
  const url = new URL(destination);
  assert.equal(url.origin,'https://another.example');
  assert.equal(url.searchParams.get('open'),'settings_backup');
  assert.equal(url.searchParams.get('driveConsent'),'ok');
});
test('foreign domain, google callback origin and malformed result cannot cause an open redirect',()=>{
  const rejected=driveConsentReturnUrl({
    requestedOrigin:'https://evil.example',allowedOrigins:new Set(['https://company.example']),result:'failed'
  });
  assert.equal(new URL(rejected).origin,'https://company.example');
  assert.equal(driveConsentReturnUrl({
    requestedOrigin:'https://evil.example',allowedOrigins:[],result:'ok'
  }),null);
  assert.equal(driveConsentReturnUrl({
    requestedOrigin:'https://company.example',allowedOrigins:allowed,result:'token=secret'
  }),null);
});
