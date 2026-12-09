import crypto from 'node:crypto';
import {InputError} from './sync-domain.mjs';

/** Persistent barcode-only capabilities; no accounting tokens or documents. */
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{20,100}$/.test(value);
const validToken=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{40,110}$/.test(value);
const displayName=value=>String(value||'هاتف ماسح').trim().replace(/[\x00-\x1f\x7f]/g,'').slice(0,48)||'هاتف ماسح';

export class TrustedBarcodeDevices {
  constructor(pool,workspace){this.pool=pool;this.workspace=workspace;}
  async prepare(){
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS barcode_trusted_devices (
        workspace text NOT NULL,
        device_id text NOT NULL,
        owner_id text NOT NULL,
        label text NOT NULL,
        token_sha256 char(64) NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(workspace,device_id)
      );
      CREATE INDEX IF NOT EXISTS barcode_trusted_owner_idx
        ON barcode_trusted_devices(workspace,owner_id);
    `);
  }
  async enroll(ownerId,label){
    if(typeof ownerId!=='string'||!ownerId||ownerId.length>128)
      throw new InputError('BARCODE_OWNER_REQUIRED',403);
    const count=await this.pool.query(
      'SELECT count(*)::integer AS total FROM barcode_trusted_devices WHERE workspace=$1 AND owner_id=$2',
      [this.workspace,ownerId]);
    if(Number(count.rows[0]?.total||0)>=24)
      throw new InputError('BARCODE_TRUST_LIMIT',429);
    const deviceId=crypto.randomBytes(18).toString('base64url');
    const token=crypto.randomBytes(32).toString('base64url');
    await this.pool.query(
      'INSERT INTO barcode_trusted_devices (workspace,device_id,owner_id,label,token_sha256) VALUES ($1,$2,$3,$4,$5)',
      [this.workspace,deviceId,ownerId,displayName(label),digest(token)]);
    return {trustedDeviceId:deviceId,trustedDeviceToken:token};
  }
  async authenticate(deviceId,token){
    if(!validId(deviceId)||!validToken(token))
      throw new InputError('BARCODE_TRUST_INVALID',403);
    const found=await this.pool.query(
      'SELECT device_id,owner_id,label FROM barcode_trusted_devices WHERE workspace=$1 AND device_id=$2 AND token_sha256=$3',
      [this.workspace,deviceId,digest(token)]);
    if(!found.rows[0])throw new InputError('BARCODE_TRUST_REVOKED',403);
    return found.rows[0];
  }
  async touch(deviceId){
    await this.pool.query(
      'UPDATE barcode_trusted_devices SET last_seen_at=now() WHERE workspace=$1 AND device_id=$2',
      [this.workspace,deviceId]);
  }
  async list(ownerId){
    const result=await this.pool.query(
      'SELECT device_id AS "id",label AS "name",created_at AS "createdAt",last_seen_at AS "lastSeen" FROM barcode_trusted_devices WHERE workspace=$1 AND owner_id=$2 ORDER BY created_at DESC LIMIT 24',
      [this.workspace,ownerId]);
    return {devices:result.rows};
  }
  async forget(ownerId,deviceId){
    if(!validId(deviceId))throw new InputError('BARCODE_TRUST_INVALID',403);
    const deleted=await this.pool.query(
      'DELETE FROM barcode_trusted_devices WHERE workspace=$1 AND owner_id=$2 AND device_id=$3 RETURNING device_id',
      [this.workspace,ownerId,deviceId]);
    return {ok:deleted.rowCount>0};
  }
  async forgetSelf(deviceId,token){
    const device=await this.authenticate(deviceId,token);
    await this.forget(device.owner_id,device.device_id);
    return device;
  }
}
