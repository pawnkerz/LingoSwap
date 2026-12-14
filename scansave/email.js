'use strict';
const crypto=require('node:crypto');

const RESEND_ENDPOINT='https://api.resend.com/emails';
function readConfig(env=process.env){
 const apiKey=String(env.RESEND_API_KEY||'').trim();
 const from=String(env.RESEND_FROM||'').trim();
 const appUrl=String(env.RESEND_APP_URL||'https://scansave-beta.onrender.com').trim().replace(/\/$/,'');
 return {apiKey,from,appUrl,configured:!!(apiKey&&from)};
}
function digestToken(token){return crypto.createHash('sha256').update(String(token)).digest('hex')}
function createToken(){return crypto.randomBytes(32).toString('base64url')}
function link(appUrl,path,token){return appUrl+path+(path.includes('?')?'&':'?')+'token='+encodeURIComponent(token)}
function escapeHTML(value){return String(value??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))}
function buildMessage(kind,{name,token,email},cfg=readConfig()){
 const safeName=escapeHTML(name||'there'),safeEmail=escapeHTML(email||'');
 const isReset=kind==='reset';
 const href=link(cfg.appUrl,isReset?'/?reset_password=1':'/?verify_email=1',token);
 const subject=isReset?'Reset your ScanSave password':'Verify your ScanSave email';
 const intro=isReset?'Use this link to choose a new ScanSave password. It expires soon and can only be used once.':'Confirm this email to activate your ScanSave account and keep your saved address and coupons private.';
 return {from:cfg.from,to:[email],subject,html:'<p>Hello '+safeName+',</p><p>'+intro+'</p><p><a href="'+href+'">'+(isReset?'Reset your password':'Verify your email')+'</a></p><p>This link was requested for '+safeEmail+'. If you did not request it, you can ignore this message.</p>'};
}
async function sendEmail(message,cfg=readConfig(),fetchImpl=fetch){
 if(!cfg.configured)throw Error('EMAIL_PROVIDER_NOT_CONFIGURED');
 const payload={from:message.from||cfg.from,to:Array.isArray(message.to)?message.to:[message.to],subject:message.subject,html:message.html};
 const response=await fetchImpl(RESEND_ENDPOINT,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+cfg.apiKey},body:JSON.stringify(payload)});
 const raw=await response.text();
 let body;try{body=JSON.parse(raw)}catch{body={}};
 if(!response.ok)throw Error('EMAIL_PROVIDER_REQUEST_FAILED');
 return body;
}
module.exports={RESEND_ENDPOINT,readConfig,digestToken,createToken,buildMessage,sendEmail};
