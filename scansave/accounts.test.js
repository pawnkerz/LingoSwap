'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const account=require('./accounts');
test('address must contain a valid US street, city, state and ZIP',()=>{
 const a=account.normalizeAddress({line1:' 123 Main Street ',line2:' Apt 4 ',city:' Puyallup ',state:'wa',postal_code:'98374-1234'});
 assert.deepEqual(a,{line1:'123 Main Street',line2:'Apt 4',city:'Puyallup',state:'WA',postal_code:'98374',country:'US'});
 for(const bad of [
  {line1:'X',city:'Puyallup',state:'WA',postal_code:'98374'},
  {line1:'123 Main Street',city:'Puyallup',state:'ZZ',postal_code:'98374'},
  {line1:'123 Main Street',city:'Puyallup',state:'WA',postal_code:'invalid'}]){
  assert.throws(()=>account.normalizeAddress(bad));
 }
});
test('identity requires person name, real email structure and an address',()=>{
 const p=account.normalizeProfile({first_name:' A ',last_name:' Jones ',email:' PERSON@Example.COM ',
  address:{line1:'123 Main Street',city:'Seattle',state:'WA',postal_code:'98101'}});
 assert.equal(p.email,'person@example.com');assert.equal(p.first_name,'A');
 assert.throws(()=>account.normalizeProfile({first_name:'A',last_name:'B',email:'no',address:p.address}));
});
test('Google identity requires a verified email and never invents an address',()=>{
 const p=account.normalizeGoogleIdentity({subject:'google-1',email:' PERSON@Example.COM ',emailVerified:true,firstName:'Test',lastName:'Person'});
 assert.deepEqual(p,{subject:'google-1',email:'person@example.com',first_name:'Test',last_name:'Person'});
 assert.throws(()=>account.normalizeGoogleIdentity({subject:'google-1',email:'person@example.com',emailVerified:false,firstName:'Test',lastName:'Person'}),/GOOGLE_EMAIL_NOT_VERIFIED/);
});
test('password hashes are salted, constant-time comparable and not stored as plaintext',()=>{
 const password='LongSecurePass1234';
 assert.ok(account.strongPassword(password));
 assert.equal(account.strongPassword('short'),false);
 const x=account.hashPassword(password),y=account.hashPassword(password);
 assert.notEqual(x.hash,y.hash);assert.notEqual(x.salt,y.salt);
 assert.ok(account.verifyPassword(password,x.salt,x.hash));
 assert.equal(account.verifyPassword('IncorrectPass1234',x.salt,x.hash),false);
});
test('bearer token parsing does not accept prefixes or arbitrary free text',()=>{
 assert.equal(account.bearer('Bearer '+('A'.repeat(43))),'A'.repeat(43));
 assert.equal(account.bearer('Token '+('A'.repeat(43))),null);
 assert.equal(account.bearer('Bearer password'),null);
});
test('paper coupon keeps exactly sourced barcode but never asserts its redemption',()=>{
 const c=account.normalizeCoupon({store_id:'target',title:'Save five dollars',code:'EXACT-CODE-123',barcode_value:'BARCODE128TEST',
  barcode_format:'code_128',discount_type:'fixed',discount_value:5,min_spend:20,channel:'in_store',
  valid_until:'2027-01-15',terms:'One per person; original coupon required'});
 assert.equal(c.barcode_value,'BARCODE128TEST');assert.equal(c.discount_value,5);
 assert.equal(c.min_spend,20);assert.equal(c.code,'EXACT-CODE-123');
 assert.throws(()=>account.normalizeCoupon({...c,barcode_format:'qr_code'}));
 assert.throws(()=>account.normalizeCoupon({...c,code:null,barcode_value:null}));
});
test('completed purchase validation prevents invented savings and negative totals',()=>{
 const p=account.normalizePurchase({id:'receipt-1',date:'2026-12-14',before:45.99,after:37.99,stores:'Walmart'});
 assert.equal(p.before,4599);assert.equal(p.after,3799);
 assert.throws(()=>account.normalizePurchase({id:'x',date:'2026-12-14',before:20,after:25}));
});
test('storage unavailable fails closed instead of creating browser-only accounts',async()=>{
 if(!process.env.DATABASE_URL){
  const result=await account.init();
  assert.equal(result,false);assert.equal(account.status().ready,false);
  await assert.rejects(()=>account.signup({}),/ACCOUNT_STORAGE_UNAVAILABLE/);
 }
});
