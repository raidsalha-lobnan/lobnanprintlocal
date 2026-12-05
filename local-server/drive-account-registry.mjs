// PostgreSQL records the chosen Google account, never OAuth tokens or crypt keys.
// A switch begins a NEW encrypted vault. Old records, cloud files and backups stay intact.
const canonicalEmail=value=>String(value||'').trim().toLowerCase();
const validEmail=value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)&&value.length<=254;
const error=code=>Object.assign(new Error(code),{status:409});

export class DriveAccountRegistry {
  constructor({pool,workspace}) {
    this.pool=pool;
    this.workspace=workspace;
  }
  async prepare(){
    await this.pool.query('CREATE TABLE IF NOT EXISTS sync_drive_account_bindings ('+
      'workspace TEXT NOT NULL, generation BIGINT GENERATED ALWAYS AS IDENTITY, '+
      'email TEXT NOT NULL, connected_by TEXT NOT NULL, '+
      'connected_at TIMESTAMPTZ NOT NULL DEFAULT now(), '+
      'switched_at TIMESTAMPTZ, PRIMARY KEY(workspace,generation))');
    await this.pool.query('CREATE UNIQUE INDEX IF NOT EXISTS sync_drive_account_active_workspace '+
      'ON sync_drive_account_bindings(workspace) WHERE switched_at IS NULL');
    // Legacy rows are associated with the old account on the first verified switch.
    await this.pool.query('ALTER TABLE sync_drive_attachments '+
      'ADD COLUMN IF NOT EXISTS drive_account_email TEXT');
  }
  async current(){
    const result=await this.pool.query('SELECT email,connected_at FROM sync_drive_account_bindings '+
      'WHERE workspace=$1 AND switched_at IS NULL LIMIT 1',[this.workspace]);
    const item=result.rows[0];
    return item?{email:item.email,connectedAt:item.connected_at}:null;
  }
  async history(){
    const result=await this.pool.query('SELECT email,connected_at,switched_at '+
      'FROM sync_drive_account_bindings WHERE workspace=$1 ORDER BY generation DESC LIMIT 30',
      [this.workspace]);
    return result.rows.map(row=>({email:row.email,connectedAt:row.connected_at,
      switchedAt:row.switched_at}));
  }
  async activate({email,expectedPreviousEmail=null,actorId}){
    email=canonicalEmail(email);
    const previous=expectedPreviousEmail?canonicalEmail(expectedPreviousEmail):null;
    if(!validEmail(email)|| (previous&&!validEmail(previous))||
      !actorId||String(actorId).length>180)throw error('DRIVE_ACCOUNT_RECORD_INVALID');
    const client=await this.pool.connect();
    let inTx=false;
    try{
      await client.query('BEGIN');inTx=true;
      const workspace=await client.query('SELECT id FROM sync_workspaces WHERE id=$1 FOR UPDATE',
        [this.workspace]);
      if(!workspace.rows.length)throw error('DRIVE_WORKSPACE_NOT_FOUND');
      const active=(await client.query('SELECT email FROM sync_drive_account_bindings '+
        'WHERE workspace=$1 AND switched_at IS NULL FOR UPDATE',[this.workspace])).rows[0]?.email||null;
      if(active&&active!==previous)
        throw error('DRIVE_ACCOUNT_CHANGED_RETRY');
      if(active===email){
        await client.query('COMMIT');inTx=false;return;
      }
      if(!active&&previous&&previous!==email){
        // The original installation predates the registry. Record its verified owner.
        await client.query('INSERT INTO sync_drive_account_bindings '+
          '(workspace,email,connected_by,switched_at) VALUES ($1,$2,$3,now())',
          [this.workspace,previous,actorId]);
      }
      if(previous&&previous!==email){
        // All previously unlabelled attachment references belonged to that vault.
        await client.query('UPDATE sync_drive_attachments SET drive_account_email=$2 '+
          'WHERE workspace=$1 AND drive_account_email IS NULL',
          [this.workspace,previous]);
      }
      if(active)await client.query('UPDATE sync_drive_account_bindings SET switched_at=now() '+
        'WHERE workspace=$1 AND switched_at IS NULL',[this.workspace]);
      await client.query('INSERT INTO sync_drive_account_bindings '+
        '(workspace,email,connected_by) VALUES($1,$2,$3)',
        [this.workspace,email,actorId]);
      await client.query('COMMIT');inTx=false;
    }catch(e){if(inTx)await client.query('ROLLBACK').catch(()=>{});throw e;}
    finally{client.release();}
  }
}
