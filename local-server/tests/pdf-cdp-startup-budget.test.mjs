import test from 'node:test';
import assert from 'node:assert/strict';
import {printCdpTimeoutMs} from '../print-surface-pdf.mjs';

test('Windows GitHub Actions gets a bounded Chrome startup handshake budget',()=>{
 assert.equal(printCdpTimeoutMs('Target.getTargets',{GITHUB_ACTIONS:'true'}),45000);
 assert.equal(printCdpTimeoutMs('Target.getTargets',{GITHUB_ACTIONS:'false'}),15000);
 assert.equal(printCdpTimeoutMs('Target.getTargets',{}),15000);
});
test('real PDF verification, resource readiness, and all later CDP operations keep their original limits',()=>{
 for(const env of [{GITHUB_ACTIONS:'true'},{}]){
  assert.equal(printCdpTimeoutMs('Page.printToPDF',env),60000);
  assert.equal(printCdpTimeoutMs('Runtime.evaluate',env),25000);
  assert.equal(printCdpTimeoutMs('Network.setBlockedURLs',env),15000);
  assert.equal(printCdpTimeoutMs('Page.getFrameTree',env),15000);
 }
});
