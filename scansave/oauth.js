'use strict';
const crypto=require('node:crypto');

const clean=(value,max)=>String(value??'').trim().replace(/\s+/g,' ').slice(0,max);
const emailOK=value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const configKeys=['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REDIRECT_URI'];

function readConfig(env=process.env){
 const clientId=clean(env.GOOGLE_CLIENT_ID,300),clientSecret=String(env.GOOGLE_CLIENT_SECRET||''),redirectUri=clean(env.GOOGLE_REDIRECT_URI,800);
 return {clientId,clientSecret,redirectUri,configured:!!(clientId&&clientSecret&&redirectUri)};
}
function sign(value,secret){return crypto.createHmac('sha256',secret).update(value).digest('base64url')}
function createState(secret,now=Date.now()){
 if(!secret)throw Error('OAUTH_STATE_SECRET_REQUIRED');
 const payload=Buffer.from(JSON.stringify({iat:now,nonce:crypto.randomBytes(18).toString('base64url')})).toString('base64url');
 return payload+'.'+sign(payload,secret);
}
function verifyState(state,secret,now=Date.now(),maxAge=10*60*1000){
 try{
  const [payload,signature]=String(state||'').split('.');
  if(!payload||!signature||!secret||!crypto.timingSafeEqual(Buffer.from(signature),Buffer.from(sign(payload,secret))))return false;
  const data=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
  return Number.isFinite(data.iat)&&now>=data.iat&&now-data.iat<=maxAge&&typeof data.nonce==='string'&&data.nonce.length>=16;
 }catch{return false}
}
function authorizationURL(cfg,state){
 const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 url.searchParams.set('client_id',cfg.clientId);url.searchParams.set('redirect_uri',cfg.redirectUri);
 url.searchParams.set('response_type','code');url.searchParams.set('scope','openid email profile');
 url.searchParams.set('state',state);url.searchParams.set('prompt','select_account');
 return url.href;
}
async function jsonResponse(response){
 if(!response||!response.ok)throw Error('GOOGLE_OAUTH_REQUEST_FAILED');
 const data=await response.json();if(!data||typeof data!=='object')throw Error('GOOGLE_OAUTH_REQUEST_FAILED');
 return data;
}
async function exchangeCode(code,cfg,fetchImpl=fetch){
 if(!cfg?.configured||typeof code!=='string'||code.length<8)throw Error('GOOGLE_OAUTH_REQUEST_FAILED');
 const token=await jsonResponse(await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:new URLSearchParams({code,client_id:cfg.clientId,client_secret:cfg.clientSecret,redirect_uri:cfg.redirectUri,grant_type:'authorization_code'})}));
 if(typeof token.access_token!=='string'||!token.access_token)throw Error('GOOGLE_OAUTH_REQUEST_FAILED');
 const profile=await jsonResponse(await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Accept:'application/json',Authorization:'Bearer '+token.access_token}}));
 const subject=clean(profile.sub,255),email=clean(profile.email,255).toLowerCase();
 if(!subject||!emailOK(email)||profile.email_verified!==true)throw Error('GOOGLE_EMAIL_NOT_VERIFIED');
 return {subject,email,emailVerified:true,firstName:clean(profile.given_name||profile.name?.split(/\s+/)[0],75)||'Google',lastName:clean(profile.family_name||profile.name?.split(/\s+/).slice(1).join(' '),75)||'User'};
}

module.exports={readConfig,createState,verifyState,authorizationURL,exchangeCode,configKeys};
