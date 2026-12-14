'use strict';
// Dedicated, authenticated JSON endpoints. No address, password or bearer token is logged.
const crypto=require('node:crypto');
const account=require('./accounts');
const oauth=require('./oauth');
const prefixes=['/api/auth/','/api/user-coupons','/api/user-purchases'];
const methods={
 '/api/auth/status':['GET'],'/api/auth/signup':['POST'],'/api/auth/signin':['POST'],
 '/api/auth/google/start':['GET'],'/api/auth/google/callback':['GET'],'/api/auth/google/exchange':['POST'],
 '/api/auth/verify-email':['GET'],'/api/auth/resend-verification':['POST'],
 '/api/auth/forgot-password':['POST'],'/api/auth/reset-password':['POST'],
 '/api/auth/session':['GET'],'/api/auth/profile':['PATCH'],'/api/auth/signout':['POST'],
 '/api/user-coupons':['GET','POST','DELETE'],'/api/user-purchases':['GET','POST','DELETE']
};
const safeError=e=>{
 const allowed=['ADDRESS_REQUIRED','VALID_US_ADDRESS_REQUIRED','INVALID_PROFILE_FIELDS','PASSWORD_NEEDS_12_CHARS_WITH_LETTERS_AND_NUMBERS',
 'EMAIL_ALREADY_REGISTERED','INVALID_CREDENTIALS','NAME_REQUIRED','PROFILE_NOT_FOUND',
 'COUPON_DETAILS_REQUIRED','LINEAR_BARCODE_FORMAT_REQUIRED','INVALID_DISCOUNT','INVALID_RECEIPT',
 'EMAIL_PROVIDER_NOT_CONFIGURED','EMAIL_DELIVERY_FAILED','EMAIL_NOT_VERIFIED',
 'INVALID_VERIFICATION_TOKEN','INVALID_RESET_TOKEN'];
const googleStates=new Map(),googleExchanges=new Map();
const appURL=()=>String(process.env.RESEND_APP_URL||'https://scansave-beta.onrender.com').trim().replace(/\/$/,'');
const stateSecret=()=>String(process.env.GOOGLE_OAUTH_STATE_SECRET||process.env.GOOGLE_CLIENT_SECRET||'');
function redirect(res,url){res.writeHead(302,{'Location':url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end()}
function googleResultURL(params){const url=new URL(appURL()+'/');url.searchParams.set('google_oauth',params.status);if(params.code)url.searchParams.set('code',params.code);if(params.reason)url.searchParams.set('reason',params.reason);return url.href}
function pruneGoogle(){const now=Date.now();for(const [key,value] of googleStates)if(value<now)googleStates.delete(key);for(const [key,value] of googleExchanges)if(value.expires<now)googleExchanges.delete(key)}
function consumeExchange(code){pruneGoogle();const row=googleExchanges.get(String(code||''));if(!row){return null}googleExchanges.delete(String(code));return row}
 return allowed.includes(e.message)?e.message:'REQUEST_NOT_COMPLETED';
};
async function readBody(req,max=16000){
 if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))throw Error('JSON_REQUIRED');
 let text='';
 for await(const part of req){
  text+=part.toString('utf8');
  if(text.length>max)throw Error('REQUEST_TOO_LARGE');
 }
 try{const obj=JSON.parse(text);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error();return obj}
 catch{throw Error('INVALID_JSON')}
}
async function handler(req,res,host,origin,json){
 const route=host.pathname;
 if(!methods[route])return false;
 if(!methods[route].includes(req.method)){json(res,405,{error:'METHOD_NOT_ALLOWED'},origin);return true}
 if(route==='/api/auth/status'){
  await account.init();json(res,200,{status:'ok',account:account.status()},origin);return true;
 }
 if(!(await account.init())){
  json(res,503,{error:'ACCOUNT_SERVICE_UNAVAILABLE',account:account.status()},origin);return true;
 }
 try{
  if(route==='/api/auth/google/start'){
   const cfg=oauth.readConfig();if(!cfg.configured){redirect(res,googleResultURL({status:'error',reason:'not_configured'}));return true}
   const state=oauth.createState(stateSecret());googleStates.set(state,Date.now()+10*60*1000);pruneGoogle();redirect(res,oauth.authorizationURL(cfg,state));return true;
  }
  if(route==='/api/auth/google/callback'){
   const state=String(host.searchParams.get('state')||''),code=String(host.searchParams.get('code')||'');
   const valid=oauth.verifyState(state,stateSecret())&&googleStates.delete(state);
   if(!valid||!code){redirect(res,googleResultURL({status:'error',reason:'invalid_request'}));return true}
   try{
    const result=await account.googleSignin(await oauth.exchangeCode(code,oauth.readConfig()));
    const handoff=crypto.randomBytes(32).toString('base64url');googleExchanges.set(handoff,{expires:Date.now()+60*1000,token:result.token,profile:result.profile});pruneGoogle();
    redirect(res,googleResultURL({status:'exchange',code:handoff}));
   }catch{redirect(res,googleResultURL({status:'error',reason:'provider_failed'}))}
   return true;
  }
  if(route==='/api/auth/google/exchange'){
   const result=consumeExchange((await readBody(req)).code);
   if(!result){json(res,400,{error:'GOOGLE_OAUTH_FAILED'},origin);return true}
   json(res,200,{status:'ok',token:result.token,profile:result.profile},origin);return true;
  }
  if(route==='/api/auth/verify-email'){
   const profile=await account.verifyEmail(String(host.searchParams.get('token')||''));
   json(res,200,{status:'ok',verified:true,profile},origin);return true;
  }
  if(route==='/api/auth/resend-verification'){
   await account.resendVerification((await readBody(req)).email);
   json(res,202,{status:'ok',message:'If that address has an unverified ScanSave account, a verification email is on its way.'},origin);return true;
  }
  if(route==='/api/auth/forgot-password'){
   await account.requestPasswordReset((await readBody(req)).email);
   json(res,202,{status:'ok',message:'If that address is registered, a password reset email is on its way.'},origin);return true;
  }
  if(route==='/api/auth/reset-password'){
   const body=await readBody(req),profile=await account.resetPassword(body.token,body.password);
   json(res,200,{status:'ok',reset:true,profile},origin);return true;
  }
  if(route==='/api/auth/signup'){
   const result=await account.signup(await readBody(req));
   json(res,201,{status:'ok',...result},origin);return true;
  }
  if(route==='/api/auth/signin'){
   const result=await account.signin(await readBody(req));
   json(res,200,{status:'ok',...result},origin);return true;
  }
  const token=account.bearer(req.headers.authorization);
  const user=await account.session(token);
  if(!user){json(res,401,{error:'SIGN_IN_REQUIRED'},origin);return true}
  if(route==='/api/auth/session'){
   json(res,200,{status:'ok',profile:user},origin);return true;
  }
  if(route==='/api/auth/signout'){
   await account.signout(token);json(res,200,{status:'ok',signed_out:true},origin);return true;
  }
  if(route==='/api/auth/profile'){
   const updated=await account.updateProfile(user.id,await readBody(req));
   json(res,200,{status:'ok',profile:updated},origin);return true;
  }
  if(route==='/api/user-coupons'){
   if(req.method==='GET'){
    const storeId=String(host.searchParams.get('store_id')||'').slice(0,100);
    const result=await account.listCoupons(user.id,storeId);
    json(res,200,{status:'ok',coupons:result},origin);return true;
   }
   if(req.method==='POST'){
    const p=await readBody(req);
    const result=await account.addCoupon(user.id,p);
    json(res,201,{status:'ok',coupon:result,verification:'user_supplied_unverified',barcode_authorized:false},origin);return true;
   }
   const id=String(host.searchParams.get('id')||'');
   if(!/^[0-9a-f-]{36}$/.test(id)){json(res,400,{error:'INVALID_COUPON_ID'},origin);return true}
   json(res,200,{status:'ok',deleted:await account.removeCoupon(user.id,id)},origin);return true;
  }
  if(route==='/api/user-purchases'){
   if(req.method==='GET'){
    json(res,200,{status:'ok',purchases:await account.listPurchases(user.id)},origin);return true;
   }
   if(req.method==='POST'){
    const result=await account.addPurchase(user.id,await readBody(req));
    json(res,201,{status:'ok',...result},origin);return true;
   }
   const id=String(host.searchParams.get('id')||'').slice(0,120);
   if(!id){json(res,400,{error:'INVALID_PURCHASE_ID'},origin);return true}
   json(res,200,{status:'ok',deleted:await account.removePurchase(user.id,id)},origin);return true;
  }
 }catch(e){
  const status=e.message==='EMAIL_ALREADY_REGISTERED'?409:e.message==='INVALID_CREDENTIALS'?401:
   e.message==='ACCOUNT_STORAGE_UNAVAILABLE'?503:400;
  json(res,status,{error:safeError(e)},origin);return true;
 }
 return true;
}
module.exports={handler,readBody};
