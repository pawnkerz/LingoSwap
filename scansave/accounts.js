'use strict';
// ScanSave authenticated persistence. Raw address and session tokens never appear in URLs or logs.
const crypto=require('node:crypto');
const email=require('./email');
const oauth=require('./oauth');
const STATES=new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
const clean=(x,max)=>String(x??'').trim().replace(/\s+/g,' ').slice(0,max);
const emailOK=x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const emptyAddress={line1:'',line2:'',city:'',state:'',postal_code:'',country:'US'};
const money=x=>x===''||x==null?null:(Number.isFinite(Number(x))&&Number(x)>=0&&Number(x)<=50000?Math.round(Number(x)*100):NaN);
const DB=process.env.DATABASE_URL;
let pool=null,ready=false,lastError=null,initialization=null;
function normalizeAddress(a){
 if(!a||typeof a!=='object'||Array.isArray(a))throw Error('ADDRESS_REQUIRED');
 const street=clean(a.line1,110),line2=clean(a.line2,90),city=clean(a.city,80),
 state=clean(a.state,2).toUpperCase(),postal_code=clean(a.postal_code||a.zip,10);
 if(street.length<4||city.length<2||!STATES.has(state)||!/^\d{5}(?:-\d{4})?$/.test(postal_code))
  throw Error('VALID_US_ADDRESS_REQUIRED');
 return {line1:street,line2,city,state,postal_code:postal_code.slice(0,5),country:'US'};
}
function normalizeProfile(input){
 const first_name=clean(input.first_name,75),last_name=clean(input.last_name,75),email=clean(input.email,255).toLowerCase();
 if(!first_name||!last_name||!emailOK(email))throw Error('INVALID_PROFILE_FIELDS');
 return {first_name,last_name,email,address:normalizeAddress(input.address)};
}
function strongPassword(p){return typeof p==='string'&&p.length>=12&&p.length<=128&&/[A-Za-z]/.test(p)&&/[0-9]/.test(p)}
function hashPassword(password,salt=crypto.randomBytes(24).toString('base64url')){
 const hash=crypto.scryptSync(password,salt,64,{N:1<<14,r:8,p:1,maxmem:48*1024*1024}).toString('base64url');
 return {salt,hash};
}
function verifyPassword(password,salt,hash){
 try{
  const a=Buffer.from(hashPassword(password,salt).hash,'base64url'),b=Buffer.from(hash,'base64url');
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
 }catch{return false}
}
function sessionHash(token){return crypto.createHash('sha256').update(token).digest('hex')}
function bearer(value){const m=/^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(value||'');return m?m[1]:null}
function configured(){return !!process.env.DATABASE_URL}
function status(){const mail=email.readConfig(),google=oauth.readConfig();return {configured:configured(),ready,storage:'postgres',last_error:ready?null:lastError,
  location_resolution:'postal_and_state_only',geocoding_connected:false,tax_rate_provider_connected:false,
  email_verification:{configured:mail.configured,sender_configured:!!mail.from},
  google_oauth:{configured:google.configured}}}
function need(){if(!ready||!pool)throw Error('ACCOUNT_STORAGE_UNAVAILABLE')}
function publicUser(u){return {id:u.id,first_name:u.first_name,last_name:u.last_name,email:u.email,address:u.address,email_verified:!!u.email_verified_at,updated_at:u.updated_at}}
async function init(){
 if(!configured()){lastError='DATABASE_URL_NOT_CONFIGURED';return false}
 if(initialization)return initialization;
 initialization=(async()=>{
  try{
   const {Pool}=require('pg');
   pool=new Pool({connectionString:process.env.DATABASE_URL,max:6,idleTimeoutMillis:20000,connectionTimeoutMillis:7000});
   await pool.query('select 1');
   const sql=[
    'create table if not exists scansave_users (id uuid primary key default gen_random_uuid(), first_name varchar(75) not null,last_name varchar(75) not null,email varchar(255) not null unique,password_salt varchar(80) not null,password_hash varchar(180) not null,address jsonb not null,email_verified_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now())',
    'alter table scansave_users add column if not exists email_verified_at timestamptz',
    'alter table scansave_users add column if not exists oauth_provider varchar(24)',
    'alter table scansave_users add column if not exists oauth_subject varchar(255)',
    'create unique index if not exists ss_users_oauth_idx on scansave_users(oauth_provider,oauth_subject) where oauth_provider is not null and oauth_subject is not null',
    'create table if not exists scansave_sessions (token_hash char(64) primary key,user_id uuid not null references scansave_users(id) on delete cascade,expires_at timestamptz not null,created_at timestamptz not null default now())',
    'create index if not exists ss_sessions_user_idx on scansave_sessions(user_id)',
    'create table if not exists scansave_email_tokens (token_hash char(64) primary key,user_id uuid not null references scansave_users(id) on delete cascade,kind varchar(24) not null,expires_at timestamptz not null,used_at timestamptz,created_at timestamptz not null default now())',
    'create index if not exists ss_email_tokens_user_kind_idx on scansave_email_tokens(user_id,kind)',
    "create table if not exists scansave_coupons (id uuid primary key default gen_random_uuid(),user_id uuid not null references scansave_users(id) on delete cascade,store_id varchar(100) not null,title varchar(160) not null,code varchar(140),barcode_value varchar(140),barcode_format varchar(25),discount_type varchar(25) not null default 'unknown',discount_value numeric(12,2),min_spend numeric(12,2),valid_until date,terms varchar(1000) not null default '',channel varchar(30) not null default 'unknown',store_zip char(5),created_at timestamptz not null default now())",
    'create index if not exists ss_coupons_owner_store on scansave_coupons(user_id,store_id)',
    "create table if not exists scansave_purchases (id varchar(120) not null,user_id uuid not null references scansave_users(id) on delete cascade,purchase_date date not null,store_id varchar(100),store_name varchar(160),category varchar(30) not null default 'shopping',before_cents integer not null,paid_cents integer not null,created_at timestamptz not null default now(),primary key(user_id,id),constraint ss_receipt_amounts check(before_cents>=0 and paid_cents>=0 and paid_cents<=before_cents))"
   ];
   for(const statement of sql)await pool.query(statement);
   ready=true;lastError=null;return true;
  }catch{
   ready=false;lastError='DATABASE_UNAVAILABLE';
   try{await pool?.end()}catch{}pool=null;initialization=null;return false;
  }
 })();
 return initialization;
}
async function createSession(id,db){
 const token=crypto.randomBytes(32).toString('base64url');
 await db.query("insert into scansave_sessions(token_hash,user_id,expires_at) values($1,$2,now()+interval '30 days')",[sessionHash(token),id]);
 return token;
}
function requireEmailProvider(){if(!email.readConfig().configured)throw Error('EMAIL_PROVIDER_NOT_CONFIGURED')}
function normalizeGoogleIdentity(input){
 const subject=clean(input?.subject,255),address=clean(input?.email,255).toLowerCase();
 if(!subject||!emailOK(address)||input?.emailVerified!==true)throw Error('GOOGLE_EMAIL_NOT_VERIFIED');
 return {subject,email:address,first_name:clean(input.firstName,75)||'Google',last_name:clean(input.lastName,75)||'User'};
}
async function issueEmailToken(userId,kind,db){
 const token=email.createToken(),ttl=kind==='verify'?'24 hours':'1 hour';
 await db.query('delete from scansave_email_tokens where user_id=$1 and kind=$2',[userId,kind]);
 await db.query("insert into scansave_email_tokens(token_hash,user_id,kind,expires_at) values($1,$2,$3,now()+$4::interval)",[email.digestToken(token),userId,kind,ttl]);
 return token;
}
async function signup(input){
 need();requireEmailProvider();const p=normalizeProfile(input);
 if(!strongPassword(input.password))throw Error('PASSWORD_NEEDS_12_CHARS_WITH_LETTERS_AND_NUMBERS');
 const pwd=hashPassword(input.password),client=await pool.connect();
 try{
  await client.query('begin');
  const r=await client.query('insert into scansave_users(first_name,last_name,email,password_salt,password_hash,address,email_verified_at) values($1,$2,$3,$4,$5,$6::jsonb,null) returning *',
    [p.first_name,p.last_name,p.email,pwd.salt,pwd.hash,JSON.stringify(p.address)]);
  const token=await issueEmailToken(r.rows[0].id,'verify',client);
  await client.query('commit');
  try{await email.sendEmail(email.buildMessage('verify',{name:p.first_name,email:p.email,token}))}
  catch{throw Error('EMAIL_DELIVERY_FAILED')}
  return {verification_required:true,profile:publicUser(r.rows[0])};
 }catch(e){try{await client.query('rollback')}catch{}if(e.code==='23505')throw Error('EMAIL_ALREADY_REGISTERED');throw e}finally{client.release()}
}
async function signin({email,password}){
 need();email=clean(email,255).toLowerCase();
 if(!emailOK(email)||typeof password!=='string')throw Error('INVALID_CREDENTIALS');
 const r=await pool.query('select * from scansave_users where email=$1',[email]),u=r.rows[0];
 if(!u){hashPassword(password,'abcdefghijklmnopqrstuvwx');throw Error('INVALID_CREDENTIALS')}
 if(!verifyPassword(password,u.password_salt,u.password_hash))throw Error('INVALID_CREDENTIALS');
 if(!u.email_verified_at)throw Error('EMAIL_NOT_VERIFIED');
 const token=await createSession(u.id,pool);return {token,profile:publicUser(u)};
}
async function googleSignin(identity){
 need();const p=normalizeGoogleIdentity(identity);
 const existing=await pool.query("select * from scansave_users where oauth_provider='google' and oauth_subject=$1",[p.subject]);
 let u=existing.rows[0];
 if(!u){
  const byEmail=await pool.query('select * from scansave_users where email=$1',[p.email]);
  if(byEmail.rows[0]){
   const linked=await pool.query("update scansave_users set oauth_provider='google',oauth_subject=$1,email_verified_at=coalesce(email_verified_at,now()),updated_at=now() where id=$2 returning *",[p.subject,byEmail.rows[0].id]);
   u=linked.rows[0];
  }else{
   const pwd=hashPassword(crypto.randomBytes(32).toString('base64url')+'Aa1');
   const created=await pool.query("insert into scansave_users(first_name,last_name,email,password_salt,password_hash,address,email_verified_at,oauth_provider,oauth_subject) values($1,$2,$3,$4,$5,$6::jsonb,now(),'google',$7) returning *",[p.first_name,p.last_name,p.email,pwd.salt,pwd.hash,JSON.stringify(emptyAddress),p.subject]);
   u=created.rows[0];
  }
 }
 const token=await createSession(u.id,pool);return {token,profile:publicUser(u)};
}
async function verifyEmail(token){
 need();if(typeof token!=='string'||token.length<20)throw Error('INVALID_VERIFICATION_TOKEN');
 const client=await pool.connect();
 try{
  await client.query('begin');
  const digest=email.digestToken(token);
  const r=await client.query("select u.* from scansave_email_tokens t join scansave_users u on u.id=t.user_id where t.token_hash=$1 and t.kind='verify' and t.used_at is null and t.expires_at>now() for update",[digest]);
  if(!r.rows[0])throw Error('INVALID_VERIFICATION_TOKEN');
  await client.query('update scansave_users set email_verified_at=coalesce(email_verified_at,now()),updated_at=now() where id=$1',[r.rows[0].id]);
  await client.query('update scansave_email_tokens set used_at=now() where token_hash=$1',[digest]);
  await client.query('commit');return publicUser({...r.rows[0],email_verified_at:new Date().toISOString()});
 }catch(e){try{await client.query('rollback')}catch{}throw e}finally{client.release()}
}
async function resendVerification(address){
 need();requireEmailProvider();const normalized=clean(address,255).toLowerCase();if(!emailOK(normalized))return false;
 const r=await pool.query('select * from scansave_users where email=$1',[normalized]),u=r.rows[0];
 if(!u||u.email_verified_at)return true;
 const token=await issueEmailToken(u.id,'verify',pool);
 try{await email.sendEmail(email.buildMessage('verify',{name:u.first_name,email:u.email,token}))}catch{throw Error('EMAIL_DELIVERY_FAILED')}
 return true;
}
async function requestPasswordReset(address){
 need();requireEmailProvider();const normalized=clean(address,255).toLowerCase();if(!emailOK(normalized))return false;
 const r=await pool.query('select * from scansave_users where email=$1',[normalized]),u=r.rows[0];
 if(!u)return false;
 const token=await issueEmailToken(u.id,'reset',pool);
 try{await email.sendEmail(email.buildMessage('reset',{name:u.first_name,email:u.email,token}))}catch{throw Error('EMAIL_DELIVERY_FAILED')}
 return true;
}
async function resetPassword(token,password){
 need();if(typeof token!=='string'||token.length<20)throw Error('INVALID_RESET_TOKEN');
 if(!strongPassword(password))throw Error('PASSWORD_NEEDS_12_CHARS_WITH_LETTERS_AND_NUMBERS');
 const pwd=hashPassword(password),client=await pool.connect();
 try{
  await client.query('begin');
  const digest=email.digestToken(token);
  const r=await client.query("select u.* from scansave_email_tokens t join scansave_users u on u.id=t.user_id where t.token_hash=$1 and t.kind='reset' and t.used_at is null and t.expires_at>now() for update",[digest]);
  if(!r.rows[0])throw Error('INVALID_RESET_TOKEN');
  const u=r.rows[0];
  const updated=await client.query('update scansave_users set password_salt=$1,password_hash=$2,updated_at=now() where id=$3 returning *',[pwd.salt,pwd.hash,u.id]);
  await client.query('update scansave_email_tokens set used_at=now() where token_hash=$1',[digest]);
  await client.query('delete from scansave_sessions where user_id=$1',[u.id]);
  await client.query('commit');return publicUser({...updated.rows[0],email_verified_at:u.email_verified_at});
 }catch(e){try{await client.query('rollback')}catch{}throw e}finally{client.release()}
}
async function session(token){
 need();if(!/^[A-Za-z0-9_-]{32,256}$/.test(token||''))return null;
 const r=await pool.query('select u.id,u.first_name,u.last_name,u.email,u.address,u.oauth_provider,u.updated_at from scansave_sessions s join scansave_users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now()',[sessionHash(token)]);
 return r.rows[0]?publicUser(r.rows[0]):null;
}
async function signout(token){need();if(token)await pool.query('delete from scansave_sessions where token_hash=$1',[sessionHash(token)])}
async function updateProfile(uid,input){
 need();const first_name=clean(input.first_name,75),last_name=clean(input.last_name,75),address=normalizeAddress(input.address);
 if(!first_name||!last_name)throw Error('NAME_REQUIRED');
 const r=await pool.query('update scansave_users set first_name=$1,last_name=$2,address=$3::jsonb,updated_at=now() where id=$4 returning *',
 [first_name,last_name,JSON.stringify(address),uid]);
 if(!r.rows[0])throw Error('PROFILE_NOT_FOUND');
 return publicUser(r.rows[0]);
}
function normalizeCoupon(c){
 const store_id=clean(c.store_id,100),title=clean(c.title,160),
 code=String(c.code??'').trim().slice(0,140)||null,
 barcode_value=String(c.barcode_value??'').trim().slice(0,140)||null,
 barcode_format=clean(c.barcode_format,25)||null,
 valid_until=clean(c.valid_until,10)||null;
 if(!/^[a-zA-Z0-9_-]{2,100}$/.test(store_id)||title.length<3||(!code&&!barcode_value)||
   (valid_until&&!/^\d{4}-\d{2}-\d{2}$/.test(valid_until)))throw Error('COUPON_DETAILS_REQUIRED');
 if((code&&/[\x00-\x1f\x7f]/.test(code))||
    (barcode_value&&(/[\x00-\x1f\x7f]/.test(barcode_value)||
     !['code_128','upc_a','upc_e','ean_8','ean_13'].includes(barcode_format))))
   throw Error('LINEAR_BARCODE_FORMAT_REQUIRED');
 if(valid_until&&(!Number.isFinite(Date.parse(valid_until+'T12:00:00Z'))||
  new Date(valid_until+'T12:00:00Z').toISOString().slice(0,10)!==valid_until))throw Error('INVALID_EXPIRY_DATE');
 const discount_type=['fixed','percent','unknown'].includes(c.discount_type)?c.discount_type:'unknown';
 const discount_value=money(c.discount_value),min_spend=money(c.min_spend);
 if(Number.isNaN(discount_value)||Number.isNaN(min_spend)||(discount_type==='percent'&&discount_value!==null&&discount_value>10000))throw Error('INVALID_DISCOUNT');
 return {store_id,title,code,barcode_value,barcode_format,valid_until,
  discount_type,discount_value:discount_value===null?null:discount_value/100,
  min_spend:min_spend===null?null:min_spend/100,
  terms:clean(c.terms,1000),channel:['online','in_store','pickup','delivery','any','unknown'].includes(c.channel)?c.channel:'unknown',
  store_zip:/^\d{5}$/.test(c.store_zip||'')?c.store_zip:null};
}
async function addCoupon(uid,raw){
 need();const c=normalizeCoupon(raw);
 const r=await pool.query('insert into scansave_coupons(user_id,store_id,title,code,barcode_value,barcode_format,discount_type,discount_value,min_spend,valid_until,terms,channel,store_zip) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *',
 [uid,c.store_id,c.title,c.code,c.barcode_value,c.barcode_format,c.discount_type,c.discount_value,c.min_spend,c.valid_until,c.terms,c.channel,c.store_zip]);
 return r.rows[0];
}
async function listCoupons(uid,storeId){
 need();const params=[uid],where=storeId?' and store_id=$2':'';if(storeId)params.push(storeId);
 const r=await pool.query('select id,store_id,title,code,barcode_value,barcode_format,discount_type,discount_value,min_spend,valid_until,terms,channel,store_zip,created_at from scansave_coupons where user_id=$1'+where+' order by created_at desc limit 300',params);
 return r.rows.map(x=>({...x,source:'user_added',redemption_verified:false}));
}
async function removeCoupon(uid,id){
 need();const r=await pool.query('delete from scansave_coupons where user_id=$1 and id=$2 returning id',[uid,id]);return !!r.rowCount;
}
function normalizePurchase(x){
 const before=money(String(x.before)),after=money(String(x.after)),id=clean(x.id,120),
 date=clean(x.date,10);
 if(!id||!Number.isFinite(before)||!Number.isFinite(after)||after>before||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('INVALID_RECEIPT');
 return {id,date,before,after,store_id:clean(x.store_id,100)||null,stores:clean(x.stores||x.store_name,160)||'Purchase',category:x.category==='food'?'food':'shopping'};
}
async function addPurchase(uid,raw){
 need();const p=normalizePurchase(raw);
 const r=await pool.query('insert into scansave_purchases(id,user_id,purchase_date,store_id,store_name,category,before_cents,paid_cents) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(user_id,id) do nothing returning id',
 [p.id,uid,p.date,p.store_id,p.stores,p.category,p.before,p.after]);return {stored:!!r.rowCount,id:p.id};
}
async function listPurchases(uid){
 need();const r=await pool.query('select id,purchase_date,store_id,store_name,category,before_cents,paid_cents from scansave_purchases where user_id=$1 order by purchase_date desc,created_at desc limit 10000',[uid]);
 return r.rows.map(x=>({id:x.id,date:typeof x.purchase_date==='string'?x.purchase_date:x.purchase_date.toISOString().slice(0,10),store_id:x.store_id,stores:x.store_name,category:x.category,before:x.before_cents/100,after:x.paid_cents/100,saved:(x.before_cents-x.paid_cents)/100}));
}
async function removePurchase(uid,id){
 need();const r=await pool.query('delete from scansave_purchases where user_id=$1 and id=$2 returning id',[uid,id]);return !!r.rowCount;
}
module.exports={init,status,normalizeAddress,normalizeProfile,normalizeGoogleIdentity,strongPassword,hashPassword,verifyPassword,bearer,normalizeCoupon,normalizePurchase,signup,signin,googleSignin,verifyEmail,resendVerification,requestPasswordReset,resetPassword,session,signout,updateProfile,addCoupon,listCoupons,removeCoupon,addPurchase,listPurchases,removePurchase};
