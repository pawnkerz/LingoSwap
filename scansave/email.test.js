'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const email=require('./email');

test('email configuration is disabled until both a key and sender are present',()=>{
 const cfg=email.readConfig({RESEND_API_KEY:'',RESEND_FROM:'',RESEND_APP_URL:'https://scansave-beta.onrender.com'});
 assert.equal(cfg.configured,false);
 assert.equal(cfg.appUrl,'https://scansave-beta.onrender.com');
});

test('verification and reset links use opaque one-time tokens under the configured app URL',()=>{
 const cfg=email.readConfig({RESEND_API_KEY:'secret',RESEND_FROM:'ScanSave <no-reply@scansave.example>',RESEND_APP_URL:'https://scansave-beta.onrender.com'});
 const token='verification-token-fixture-1234567890';
 const verify=email.buildMessage('verify',{name:'Taylor',token,email:'person@example.com'},cfg);
 const reset=email.buildMessage('reset',{name:'Taylor',token,email:'person@example.com'},cfg);
 assert.match(verify.html,/\/?verify_email=1&token=verification-token-fixture-1234567890/);
 assert.match(reset.html,/\/?reset_password=1&token=verification-token-fixture-1234567890/);
 assert.equal(verify.to[0],'person@example.com');
 assert.notEqual(email.digestToken(token),token);
});

test('sendEmail posts only the transactional message to Resend',async()=>{
 const calls=[];
 const fetchImpl=async(url,options)=>{
  calls.push({url,options});
  return {ok:true,status:200,text:async()=>'{"id":"email_123"}'};
 };
 const cfg=email.readConfig({RESEND_API_KEY:'resend_test_key',RESEND_FROM:'ScanSave <no-reply@scansave.example>',RESEND_APP_URL:'https://scansave-beta.onrender.com'});
 const result=await email.sendEmail({to:'person@example.com',subject:'Verify your ScanSave email',html:'<p>Verify</p>'},cfg,fetchImpl);
 assert.deepEqual(result,{id:'email_123'});
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://api.resend.com/emails');
 assert.equal(calls[0].options.method,'POST');
 assert.equal(calls[0].options.headers.Authorization,'Bearer resend_test_key');
 assert.deepEqual(JSON.parse(calls[0].options.body),{from:'ScanSave <no-reply@scansave.example>',to:['person@example.com'],subject:'Verify your ScanSave email',html:'<p>Verify</p>'});
});
