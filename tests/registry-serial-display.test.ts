import test from 'node:test';
import assert from 'node:assert/strict';
import {formatRegistrySerial,registryDisplaySerials} from '../src/utils/registrySerials';
test('public registry code prefixes are distinct and serials are unchanged',()=>{
 assert.equal(formatRegistrySerial('category',1),'CTG-0001');
 assert.equal(formatRegistrySerial('unit',1),'UOM-0001');
 assert.equal(formatRegistrySerial('category',10000),'CTG-10000');
 assert.equal(formatRegistrySerial('unit',undefined),'—');
 const rows=[{id:'first',serialNumber:3},{id:'next'}];
 const serials=registryDisplaySerials(rows);
 assert.equal(serials.get('first'),3);
 assert.equal(serials.get('next'),4);
});
