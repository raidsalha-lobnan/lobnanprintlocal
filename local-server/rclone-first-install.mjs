import crypto from 'node:crypto';

// Only used when an installation has never had a rclone config.
// Give every installation its own encrypted directory inside its Google account.
// Passwords are sent to rclone via STDIN, never in shell/CLI arguments.
export async function createInitialRcloneConfig({
  clientId,clientSecret,token,runner,randomBytes=crypto.randomBytes
}) {
  if(!runner?.run||!clientId||!clientSecret||!token?.refresh_token)
    throw new Error('GOOGLE_FIRST_INSTALL_INVALID_PARAMETERS');
  const clean=value=>typeof value==='string'&&value.length>0&&!/[\r\n]/.test(value);
  if(!clean(clientId)||!clean(clientSecret))
    throw new Error('GOOGLE_FIRST_INSTALL_INVALID_OAUTH_FIELDS');
  const obscure=async()=> {
    const secret=randomBytes(32).toString('base64url');
    const result=await runner.run(['obscure','-'],{
      input:Buffer.from(secret+'\n','utf8'),maxBytes:2048
    });
    const encoded=Buffer.from(result).toString('utf8').trim();
    if(!/^[a-zA-Z0-9_-]{25,500}$/.test(encoded))
      throw new Error('GOOGLE_FIRST_INSTALL_CRYPT_PASSWORD_INVALID');
    return encoded;
  };
  const folder='lobnan-accounting-'+randomBytes(16).toString('hex');
  const password=await obscure();
  const password2=await obscure();
  const sections=[
    '[lobnan-gdrive]','type = drive','scope = drive.file',
    'client_id = '+clientId,'client_secret = '+clientSecret,
    'token = '+JSON.stringify(token),'',
    '[lobnan-encrypted]','type = crypt',
    'remote = lobnan-gdrive:'+folder+'/encrypted',
    'filename_encryption = standard','directory_name_encryption = true',
    'password = '+password,'password2 = '+password2,''
  ];
  const config=sections.join('\n');
  if(!config.includes('[lobnan-encrypted]')||
     !config.includes('remote = lobnan-gdrive:'+folder+'/encrypted'))
    throw new Error('GOOGLE_FIRST_INSTALL_CRYPT_CONFIG_FAILED');
  return config;
}
