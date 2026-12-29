import crypto from 'node:crypto';
import {promisify} from 'node:util';
const scrypt = promisify(crypto.scrypt);
const KDF_OPTIONS = {N:32768,r:8,p:1,maxmem:64*1024*1024};
const SESSION_HOURS=24*30;
const BACKGROUND_HOURS=24*90;
const DEVICE_ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const isBackgroundGrant=secret=>typeof secret==='string'&&secret.startsWith('bg1.');
export function backgroundRouteAllowed(method,path){
 return method==='POST'&&new Set(['/api/v1/push','/api/v1/push/chunks','/api/v1/push/chunks/v2/status','/api/v1/push/chunks/v2/commit','/api/v1/invoices/revise','/api/v1/documents/recover','/api/v1/vouchers/recover-date']).has(path);
}
export const normalizeLogin = value => String(value||'').trim().toLocaleLowerCase('en-US');
export const stripUserSecrets = user => {
  if(!user||typeof user!=='object'||Array.isArray(user))return user;
  const {password,passwordHash,password_hash,salt,sessionToken,token,...safe}=user;
  return safe;
};
export async function hashPassword(password) {
  if(typeof password!=='string'||!password||password.length>1024)throw new Error('INVALID_PASSWORD');
  const salt=crypto.randomBytes(16).toString('hex');
  const output=await scrypt(password,Buffer.from(salt,'hex'),64,KDF_OPTIONS);
  return 'scrypt.v1.'+salt+'.'+output.toString('hex');
}
export async function checkPassword(password,encoded) {
  if(typeof password!=='string'||password.length>1024 || typeof encoded!=='string')return false;
  const fields=encoded.split('.');
  if(fields.length!==4||fields[0]!=='scrypt'||fields[1]!=='v1'||
     !/^[a-f0-9]{32}$/.test(fields[2])||!/^[a-f0-9]{128}$/.test(fields[3]))return false;
  const original=Buffer.from(fields[3],'hex');
  const attempted=await scrypt(password,Buffer.from(fields[2],'hex'),64,KDF_OPTIONS);
  return crypto.timingSafeEqual(original,attempted);
}
const secretHash=value=>crypto.createHash('sha256').update(value).digest('hex');

export class UserAuth {
  constructor(pool,workspace){this.pool=pool;this.workspace=workspace;}
  async login(identifier,password,backgroundDeviceId){
    const normalized=normalizeLogin(identifier);
    if(!normalized||normalized.length>254||typeof password!=='string'||!password||password.length>1024)
      return null;
    const q=await this.pool.query(
      `SELECT u.user_id, u.username_normalized, u.email_normalized, u.display_name, u.role_id, u.status, u.password_hash, p.value AS profile
       FROM sync_auth_users u LEFT JOIN sync_records p
       ON p.workspace=u.workspace AND p.entity='users' AND p.record_id=u.user_id
       WHERE u.workspace=$1 AND (u.username_normalized=$2 OR u.email_normalized=$2) LIMIT 1`,
      [this.workspace,normalized]);
    const user=q.rows[0];
    // Never reveal which usernames exist, and never accept inactive accounts.
    if(!user||user.status!=='active'||!user.profile)return null;
    if(!(await checkPassword(password,user.password_hash)))return null;
    const secret=crypto.randomBytes(32).toString('base64url');
    await this.pool.query('INSERT INTO sync_auth_sessions(workspace,session_hash,user_id,expires_at) VALUES ($1,$2,$3,now()+$4::interval)',
      [this.workspace,secretHash(secret),user.user_id,SESSION_HOURS+' hours']);
    // The foreground session and posting-only device capability have separate
    // lifetimes and storage. A grant failure must not prevent a valid login.
    let backgroundGrant;
    if(typeof backgroundDeviceId==='string'&&DEVICE_ID.test(backgroundDeviceId)){
      try{backgroundGrant=await this.issueBackground(user,backgroundDeviceId);}
      catch{console.warn('BACKGROUND_GRANT_ENROLLMENT_FAILED');}
    }
    return {
      token:secret,
      ...(backgroundGrant?{backgroundGrant}:{}),
      expiresInSeconds:SESSION_HOURS*3600,
              user:stripUserSecrets(user.profile)
    };
  }
  async issueBackground(user,deviceId){
    const token='bg1.'+crypto.randomBytes(32).toString('base64url');
    // INSERT..SELECT rechecks the current password hash and active status.
    // A concurrent password reset/disable cannot mint an old grant.
    const q=await this.pool.query(
      `INSERT INTO sync_background_grants(workspace,user_id,device_id,grant_hash,password_fingerprint,expires_at)
       SELECT workspace,user_id,$3,$4,$5,now()+$6::interval FROM sync_auth_users
       WHERE workspace=$1 AND user_id=$2 AND password_hash=$7 AND status='active'
       ON CONFLICT(workspace,user_id,device_id) DO UPDATE SET
       grant_hash=excluded.grant_hash,password_fingerprint=excluded.password_fingerprint,
       expires_at=excluded.expires_at,created_at=now()
       RETURNING expires_at`,
      [this.workspace,user.user_id,deviceId.toLowerCase(),secretHash(token),
       secretHash(user.password_hash),BACKGROUND_HOURS+' hours',user.password_hash]);
    if(!q.rows[0])return undefined;
    return {token,actorId:user.user_id,deviceId:deviceId.toLowerCase(),expiresAt:new Date(q.rows[0].expires_at).getTime()};
  }
  async authenticateBackground(secret){
    if(!/^bg1\.[A-Za-z0-9_-]{43}$/.test(secret||''))return null;
    const {rows}=await this.pool.query(
      `SELECT u.password_hash,u.user_id,u.role_id,g.password_fingerprint,p.value AS profile
       FROM sync_background_grants g JOIN sync_auth_users u ON u.workspace=g.workspace AND u.user_id=g.user_id
       JOIN sync_records p ON p.workspace=u.workspace AND p.entity='users' AND p.record_id=u.user_id
       WHERE g.workspace=$1 AND g.grant_hash=$2 AND g.expires_at>now() AND u.status='active' LIMIT 1`,
       [this.workspace,secretHash(secret)]);
    const u=rows[0];
    if(!u||secretHash(u.password_hash)!==u.password_fingerprint||u.profile?.status!=='active'||
       u.profile.id!==u.user_id||u.profile.roleId!==u.role_id)return null;
    return stripUserSecrets(u.profile);
  }
  async revokeBackground(userId,deviceId){
    if(deviceId!==undefined&&(typeof deviceId!=='string'||!DEVICE_ID.test(deviceId)))return false;
    await this.pool.query(
      'DELETE FROM sync_background_grants WHERE workspace=$1 AND user_id=$2'+(deviceId?' AND device_id=$3':''),
      deviceId?[this.workspace,userId,deviceId.toLowerCase()]:[this.workspace,userId]);
    return true;
  }
  async authenticate(secret){
    if(typeof secret!=='string'||secret.length<40||secret.length>256||isBackgroundGrant(secret))return null;
    const q=await this.pool.query(
      `SELECT u.user_id,u.username_normalized,u.email_normalized,u.display_name,u.role_id,u.status,p.value AS profile
       FROM sync_auth_sessions s JOIN sync_auth_users u
         ON u.user_id=s.user_id AND u.workspace=s.workspace
       JOIN sync_records p ON p.workspace=u.workspace AND p.entity='users' AND p.record_id=u.user_id
       WHERE s.workspace=$1 AND s.session_hash=$2 AND s.expires_at>now() AND u.status='active' LIMIT 1`,
      [this.workspace,secretHash(secret)]);
    const u=q.rows[0];
    return u?stripUserSecrets(u.profile):null;
  }
  async logout(secret){
    if(typeof secret==='string'&&secret.length>=40&&secret.length<=256)
      await this.pool.query('DELETE FROM sync_auth_sessions WHERE workspace=$1 AND session_hash=$2',
        [this.workspace,secretHash(secret)]);
  }
}
