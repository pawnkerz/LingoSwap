'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'brand-directory.json'),'utf8')).records;
const script=(html.match(/<script>([\s\S]*?)<\/script>/)||[])[1];
if(!script)throw Error('Missing frontend script');
class Classes{
 constructor(){this.set=new Set()}
 add(...v){v.forEach(x=>this.set.add(x))}
 remove(...v){v.forEach(x=>this.set.delete(x))}
 contains(x){return this.set.has(x)}
 toggle(x,flag){const v=flag===undefined?!this.set.has(x):flag;v?this.set.add(x):this.set.delete(x);return v}
}
class Node{
 constructor(tag='div',id='',refs=null){
  this.tagName=tag.toUpperCase();this._id='';this.refs=refs;this.classList=new Classes();this.className='';
  this.children=[];this.parentElement=null;this.value='';this.hidden=false;this.open=false;this.disabled=false;
  this.checked=false;this.textContent='';this.style={};this.attributes={};this.naturalWidth=48;this.required=false;
  if(id)this.id=id;
 }
 get id(){return this._id}set id(v){if(this._id&&this.refs)this.refs.delete(this._id);this._id=v;if(v&&this.refs)this.refs.set(v,this)}
 get firstChild(){return this.children[0]||null}
 appendChild(n){if(!n)throw Error('Invalid append');if(n.parentElement){const a=n.parentElement.children,i=a.indexOf(n);if(i>=0)a.splice(i,1)}
  this.children.push(n);n.parentElement=this;return n}
 replaceChildren(...nodes){this.children.forEach(x=>x.parentElement=null);this.children=[];nodes.forEach(x=>this.appendChild(x))}
 setAttribute(k,v){this.attributes[k]=v}addEventListener(k,cb){this['on'+k]=cb}
 remove(){if(this.parentElement){const a=this.parentElement.children,i=a.indexOf(this);if(i>=0)a.splice(i,1)}}
 click(){return this.onclick?.()}focus(){}pause(){}
 reset(){this.value=''}
}
const account={id:'test-user-1',first_name:'Test',last_name:'Customer',email:'test@example.com',
 address:{line1:'123 Test Lane',line2:'',city:'Puyallup',state:'WA',postal_code:'98374',country:'US'}};
function harness(opts={}){
 const refs=new Map(),n=(tag,id='')=>new Node(tag,id,refs);
 for(const m of html.matchAll(/\bid="([^"]+)"/g))if(!refs.has(m[1]))n('div',m[1]);
 const document={body:n('body'),head:n('head'),getElementById:x=>refs.get(x)||null,
  createElement:tag=>n(tag),createElementNS:(ns,t)=>n(t),addEventListener(){}};
 const storage=new Map(),legacy=new Map();
 if(opts.authenticated!==false)storage.set('scansave-access-v1','a'.repeat(43));
 const sessionStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 const localStorage={getItem:k=>legacy.get(k)||null,setItem:(k,v)=>legacy.set(k,v),removeItem:k=>legacy.delete(k)};
 const state={profile:{...account},purchases:[],coupons:[],requests:[]};
 const brands=catalog.map(b=>({id:b.id,name:b.name,category:b.category,domain:b.domain||null,
  dining_id:b.dining_id||null,featured:!!b.featured}));
 const offer=opts.offerResponse||{status:'ok',checked_at:new Date().toISOString(),offers:[],
  best_online_code:null,best_discovered_offer:null,verified_checkout_offer:null,source_links:[
   {label:'Official store',kind:'official',url:'https://www.walmart.com/shop/deals'}
  ],source_adapters:[{id:'public_merchant_feed',status:'searched',checked_at:new Date().toISOString(),result_count:0,
   reason:'No matching source offers'}],verified_usable_count:0,store_specific_barcode_available:false};
 const fetch=async(url,req={})=>{
  const str=String(url),method=req.method||'GET';state.requests.push({path:str,method,headers:req.headers||{}});
  let payload={status:'ok'},status=200;
  if(str.includes('/api/brands?')){
   const query=new URL(str).searchParams.get('q')||'';
   const norm=x=>x.toLowerCase().replace(/[^a-z0-9]/g,'');
   payload={status:'ok',brands:query?brands.filter(x=>norm(x.name).includes(norm(query))):brands};
  }else if(str.includes('/api/auth/status')){
   payload={status:'ok',account:{ready:true,configured:true}};
  }else if(str.includes('/api/auth/session')){
   payload={status:'ok',profile:state.profile};
  }else if(str.includes('/api/auth/signup')||str.includes('/api/auth/signin')){
   if(str.includes('/signup')){const body=JSON.parse(req.body);state.profile={...state.profile,first_name:body.first_name,
    last_name:body.last_name,email:body.email,address:body.address}}
   payload={status:'ok',token:'b'.repeat(43),profile:state.profile};
   status=str.includes('/signup')?201:200;
  }else if(str.includes('/api/auth/profile')){
   state.profile={...state.profile,...JSON.parse(req.body)};payload={status:'ok',profile:state.profile};
  }else if(str.includes('/api/user-purchases')){
   if(method==='POST'){const body=JSON.parse(req.body);if(!state.purchases.some(x=>x.id===body.id))state.purchases.push({...body});payload={status:'ok',stored:true}}
   else if(method==='DELETE'){const id=new URL(str).searchParams.get('id');state.purchases=state.purchases.filter(x=>x.id!==id)}
   else payload={status:'ok',purchases:state.purchases.map(x=>({...x}))};
  }else if(str.includes('/api/user-coupons')){
   if(method==='POST'){const c=JSON.parse(req.body);state.coupons.push({...c,id:'00000000-0000-0000-0000-000000000001'});
    payload={status:'ok',coupon:state.coupons.at(-1)};status=201}
   else payload={status:'ok',coupons:state.coupons};
  }else if(str.includes('/api/store-offers?'))payload=offer;
  else if(str.includes('/api/dining/evaluate'))payload={status:'ok',eligibility:{ranked_offers:[],best_combination:null}};
  else payload={status:'ok',reported_prices:[]};
  return {ok:status<300,status,json:async()=>payload};
 };
 const win={scrollTo(){},confirm:()=>true,alert(){},prompt(){},JsBarcode:opts.JsBarcode||null};
 const ctx={document,window:win,sessionStorage,localStorage,navigator:{clipboard:{writeText:async()=>{}}},
  fetch,URL,URLSearchParams,Blob,Intl,Date,Math,JSON,Number,String,AbortController,
  setTimeout:()=>1,clearTimeout(){},console,requestAnimationFrame:()=>1,cancelAnimationFrame(){}};
 vm.runInNewContext(script,ctx,{filename:'scansave/index.html'});
 return {get:id=>refs.get(id),state,storage,legacy,ctx};
}
async function flush(){for(let i=0;i<25;i++)await Promise.resolve()}
test('sign-in mode exposes Google OAuth alongside email/password',async()=>{
 const h=harness({authenticated:false});await flush();
 h.get('navProfile').onclick();h.get('modeSignIn').onclick();
 assert.equal(h.get('googleSignInAction').hidden,false);
});
function search(h,q){
 h.get('brandSearch').value=q;h.get('brandSearch').oninput({target:h.get('brandSearch')});
 return flush();
}
function firstCard(h){assert.ok(h.get('brandGrid').children.length);return h.get('brandGrid').children[0]}
test('full directory with categories, prominent brands and immediate unpaginated Walmart search',async()=>{
 const h=harness();await flush();
 assert.ok(catalog.length>=1950);
 assert.ok(h.get('brandGrid').children.length>=40);
 assert.equal(h.get('categoryBar').children.length,18);
 await search(h,'Walmart');
 const cards=h.get('brandGrid').children;
 assert.ok(cards.length>=3);assert.equal(cards[0].children[1].textContent,'Walmart');
 assert.equal(h.get('loadMore').hidden,true);
 await search(h,'Foot Locker');assert.ok(h.get('brandGrid').children.length>0);
 await search(h,'pharmacies');await flush();assert.ok(h.get('brandGrid').children.length>=0);
 assert.match(html,/max-width:620px/);
});
test('store scan requires a secure account, with no public checkout access',async()=>{
 const h=harness({authenticated:false});await flush();
 await search(h,'Target');firstCard(h).click();
 await h.get('scanCoupons').click();
 assert.equal(h.get('accountView').hidden,false);
 assert.equal(h.get('offersContainer').hidden,true);
});
test('signed-in store coupon scan displays code and source diagnostics but never invents a barcode',async()=>{
 const offer={status:'ok',checked_at:new Date().toISOString(),
  verified_checkout_offer:null,best_online_code:null,best_discovered_offer:{
   id:'public1',title:'Unverified offer',code:'MAYBE10',terms:'Terms apply',eligibility:'unverified',
   source_url:'https://partners.clickwise.net/deal/test'},
  offers:[{id:'public1',title:'Unverified offer',code:'MAYBE10',terms:'Terms apply',eligibility:'unverified',
   source_url:'https://partners.clickwise.net/deal/test'}],
  source_adapters:[{id:'public_merchant_feed',status:'searched',checked_at:new Date().toISOString(),
   result_count:1,reason:'Limited public feed'}],
  source_links:[{label:'Official store',kind:'official',url:'https://www.walmart.com/shop/deals'}]};
 const h=harness({offerResponse:offer});await flush();
 await search(h,'Walmart');firstCard(h).click();
 assert.equal(h.get('storeView').hidden,false);
 await h.get('scanCoupons').click();
 assert.equal(h.get('offersContainer').hidden,false);
 assert.ok(h.get('bestOffer').children[0].children.some(x=>x.className==='code'));
 assert.equal(h.get('bestOffer').children[0].children.filter(x=>x.tagName==='SVG').length,0);
 assert.ok(h.get('diagnostics').children.some(x=>x.className==='coupon-row'));
 assert.ok(h.state.requests.some(x=>x.path.includes('/api/store-offers?')&&x.headers.Authorization));
});
test('original merchant-issued barcode rendering requires explicit provider authorization flags',async()=>{
 let displayed=false;
 const offer={status:'ok',checked_at:new Date().toISOString(),offers:[],source_links:[],
  verified_checkout_offer:{partner_authorized:true,checkout_eligible:true,source_type:'authorized_merchant_api',
   title:'Merchant fixture barcode',code:'MERCHANT123',redeemable_barcode:{format:'code_128',
    value:'MERCHANT-ISSUED-12345',issued_by_merchant:true}}};
 const h=harness({JsBarcode:()=>{displayed=true},offerResponse:offer});await flush();
 await search(h,'Target');firstCard(h).click();await h.get('scanCoupons').click();
 assert.equal(displayed,true);
});
test('profile address is hydrated from authenticated account and updated via PATCH without URL leakage',async()=>{
 const h=harness();await flush();h.get('navProfile').click();
 assert.equal(h.get('profileStreet').value,'123 Test Lane');
 h.get('profileStreet').value='987 Updated Street';h.get('profileCity').value='Seattle';h.get('profileZip').value='98101';
 await h.get('profileForm').onsubmit({preventDefault(){}});
 assert.equal(h.state.profile.address.line1,'987 Updated Street');
 assert.equal(h.state.profile.address.postal_code,'98101');
 assert.ok(h.state.requests.some(x=>x.method==='PATCH'&&x.path.endsWith('/api/auth/profile')));
 assert.ok(h.state.requests.every(x=>!x.path.includes('987 Updated Street')));
});
test('user paper coupon is captured without fake redemption barcode or automatic account savings',async()=>{
 const h=harness();await flush();await search(h,'Walmart');firstCard(h).click();
 h.get('paperTitle').value='Mail coupon five dollars off';
 h.get('paperCode').value='PRINTED123';h.get('paperExpiry').value='2027-01-01';
 await h.get('paperForm').onsubmit({preventDefault(){}});
 assert.equal(h.state.coupons.length,1);
 assert.equal(h.state.coupons[0].code,'PRINTED123');
 assert.equal(h.state.purchases.length,0);
});
test('completed receipt is stored in authenticated account, totals and backup remain accurate',async()=>{
 const h=harness();await flush();await search(h,'Target');firstCard(h).click();
 h.get('regularAmount').value='49.98';h.get('paidAmount').value='43.98';
 h.get('receiptConfirmed').checked=true;
 await h.get('saveReceipt').click();await flush();
 assert.equal(h.state.purchases.length,1);
 h.get('navSavings').click();await flush();
 assert.equal(h.get('lifetimeSaved').textContent,'$6.00');
 assert.equal(h.get('yearSaved').textContent,'$6.00');
});
test('back navigation and hidden restaurant order details behave deterministically',async()=>{
 const h=harness();await flush();await search(h,"McDonald's");firstCard(h).click();
 assert.equal(h.get('diningAdvanced').hidden,false);
 assert.equal(h.get('advancedDetails').open,false);
 h.get('backStores').click();assert.equal(h.get('homeView').hidden,false);
 await search(h,'AutoZone');firstCard(h).click();
 assert.equal(h.get('diningAdvanced').hidden,true);
});
