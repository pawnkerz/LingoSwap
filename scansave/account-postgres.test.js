'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');

const database=process.env.SCANSAVE_TEST_DATABASE_URL;
test('PostgreSQL-backed account, session, address and private records', {skip:!database}, async t=>{
  // Only use a dedicated test database and never the production DATABASE_URL.
  process.env.DATABASE_URL=database;
  const {server}=require('./server');
  const {Pool}=require('pg');
  const cleanup=new Pool({connectionString:database});
  const suffix=randomUUID();
  const emails=['a','b'].map(x=>x+'-'+suffix+'@example.invalid');
  t.after(async()=>{
    try { await cleanup.query('delete from scansave_users where email = any($1::text[])',[emails]); }
    finally { await cleanup.end(); }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject); server.listen(0,'127.0.0.1',resolve);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const req=async(path,status,{method='GET',body,token}={})=>{
    const headers={};
    if(body!==undefined)headers['Content-Type']='application/json';
    if(token)headers.Authorization='Bearer '+token;
    const r=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
    assert.equal(r.status,status,path);
    return r.json();
  };
  assert.equal((await req('/api/auth/status',200)).account.ready,true);
  await req('/api/user-coupons',401);
  const first_name='Test',last_name='Account',password='TestPassword42';
  const address={line1:'101 Test Lane',city:'Tacoma',state:'wa',postal_code:'98402-1234'};
  const signup=email=>req('/api/auth/signup',201,{method:'POST',body:{first_name,last_name,email,password,address}});
  const a=await signup(emails[0]);
  const b=await signup(emails[1]);
  assert.notEqual(a.profile.id,b.profile.id);
  assert.equal(a.profile.address.state,'WA');
  assert.equal(a.profile.address.postal_code,'98402');
  assert.equal(a.profile.password_hash,undefined);
  const token=a.token;
  await req('/api/auth/profile',200,{method:'PATCH',token,body:{first_name,last_name,address:{...address,line1:'102 Test Lane'}}});
  const signin=await req('/api/auth/signin',200,{method:'POST',body:{email:emails[0],password}});
  assert.equal((await req('/api/auth/session',200,{token:signin.token})).profile.address.line1,'102 Test Lane');
  const paper=await req('/api/user-coupons',201,{method:'POST',token,body:{store_id:'walmart',title:'Test paper coupon',code:'SAMPLE',valid_until:'2099-01-01'}});
  assert.equal(paper.barcode_authorized,false);
  assert.equal((await req('/api/user-coupons',200,{token})).coupons[0].code,'SAMPLE');
  assert.deepEqual((await req('/api/user-coupons',200,{token:b.token})).coupons,[]);
  assert.equal((await req('/api/user-coupons?id='+encodeURIComponent(paper.coupon.id),200,{method:'DELETE',token:b.token})).deleted,false);
  await req('/api/user-purchases',201,{method:'POST',token,body:{id:suffix,date:'2026-12-14',before:20,after:15}});
  assert.equal((await req('/api/user-purchases',200,{token})).purchases[0].saved,5);
  assert.deepEqual((await req('/api/user-purchases',200,{token:b.token})).purchases,[]);
  await req('/api/auth/signout',200,{method:'POST',token});
  await req('/api/auth/session',401,{token});
});
