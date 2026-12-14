'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const oauth=require('./oauth');

test('Google OAuth stays disabled until both client credentials are configured',()=>{
 const cfg=oauth.readConfig({});
 assert.equal(cfg.configured,false);
 assert.equal(oauth.readConfig({GOOGLE_CLIENT_ID:'id'}).configured,false);
 assert.equal(oauth.readConfig({GOOGLE_CLIENT_ID:'id',GOOGLE_CLIENT_SECRET:'secret',GOOGLE_REDIRECT_URI:'https://api.example.test/callback'}).configured,true);
});

test('Google authorization URL carries a signed state and least-privilege identity scopes',()=>{
 const cfg=oauth.readConfig({GOOGLE_CLIENT_ID:'client-id',GOOGLE_CLIENT_SECRET:'secret',GOOGLE_REDIRECT_URI:'https://api.example.test/callback'});
 const state=oauth.createState('state-secret',1000);
 const url=new URL(oauth.authorizationURL(cfg,state));
 assert.equal(url.origin,'https://accounts.google.com');
 assert.equal(url.pathname,'/o/oauth2/v2/auth');
 assert.equal(url.searchParams.get('client_id'),'client-id');
 assert.equal(url.searchParams.get('redirect_uri'),cfg.redirectUri);
 assert.equal(url.searchParams.get('scope'),'openid email profile');
 assert.equal(url.searchParams.get('response_type'),'code');
 assert.equal(oauth.verifyState(state,'state-secret',1000),true);
 assert.equal(oauth.verifyState(state,'wrong-secret',1000),false);
});

test('Google code exchange returns only a verified identity profile',async()=>{
 const cfg=oauth.readConfig({GOOGLE_CLIENT_ID:'client-id',GOOGLE_CLIENT_SECRET:'secret',GOOGLE_REDIRECT_URI:'https://api.example.test/callback'});
 const calls=[];
 const fakeFetch=async(url,options)=>{
  calls.push({url,options});
  if(url.includes('/token'))return {ok:true,json:async()=>({access_token:'access-token'})};
  return {ok:true,json:async()=>({sub:'google-subject',email:'person@example.com',email_verified:true,given_name:'Test',family_name:'Person'})};
 };
 const profile=await oauth.exchangeCode('auth-code',cfg,fakeFetch);
 assert.deepEqual(profile,{subject:'google-subject',email:'person@example.com',emailVerified:true,firstName:'Test',lastName:'Person'});
 assert.equal(calls.length,2);
 assert.equal(calls[0].url,'https://oauth2.googleapis.com/token');
 assert.equal(calls[1].url,'https://openidconnect.googleapis.com/v1/userinfo');
});
