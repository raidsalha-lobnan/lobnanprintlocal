'use strict';
const assert=require('node:assert/strict');
assert.equal(process.env.VITE_SYNC_LOGIN_MODE,'users',
 'Windows installer must use authenticated PostgreSQL login');
assert.equal(process.env.VITE_SYNC_BACKEND,'local-postgres',
 'Windows installer must use the existing PostgreSQL sync transport');
const approved=require('../config/serverLocation.cjs').apiOrigin;
assert.equal(approved,require('../config/active-server.json').apiOrigin,
 'The desktop and browser must read the exact same approved API origin');
if(process.env.VITE_PUBLIC_SYNC_API_URL)
  assert.equal(process.env.VITE_PUBLIC_SYNC_API_URL,approved,
   'A legacy environment override must not silently diverge from the canonical origin');
console.log('DESKTOP_SECURE_API_ENV_VERIFIED');
