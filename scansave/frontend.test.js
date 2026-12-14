'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');

const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'brand-directory.json'),'utf8')).records;
const source=(html.match(/<script>([\s\S]*?)<\/script>/)||[])[1];
if(!source)throw Error('ScanSave inline application JS missing');

class FakeClasses{
 constructor(){this.data=new Set()}
 add(...list){list.forEach(x=>this.data.add(x))}
 remove(...list){list.forEach(x=>this.data.delete(x))}
 contains(x){return this.data.has(x)}
 toggle(x,value){const v=value===undefined?!this.data.has(x):value;v?this.data.add(x):this.data.delete(x);return v}
}
class FakeNode{
 constructor(tag='div',id='',reg=null){
  this.tagName=tag.toUpperCase();this._id='';this.reg=reg;
  this.children=[];this.parentElement=null;this.classList=new FakeClasses();this.style={};
  this.value='';this.textContent='';this.checked=false;this.hidden=false;this.attributes={};
  this.disabled=false;this.open=false;this.src='';this.href='';this.files=null;
  if(id)this.id=id;
 }
 get id(){return this._id}
 set id(v){if(this._id&&this.reg)this.reg.delete(this._id);this._id=v;if(v&&this.reg)this.reg.set(v,this)}
 get firstChild(){return this.children[0]||null}
 appendChild(node){
  if(!node)throw Error('Cannot append null child');
  if(node.parentElement){
   const a=node.parentElement.children,i=a.indexOf(node);if(i>=0)a.splice(i,1);
  }
  node.parentElement=this;this.children.push(node);return node;
 }
 replaceChildren(...nodes){this.children.forEach(x=>x.parentElement=null);this.children=[];nodes.forEach(x=>this.appendChild(x))}
 setAttribute(k,v){this.attributes[k]=v}
 addEventListener(name,cb){this['on'+name]=cb}
 removeAttribute(k){delete this.attributes[k]}
 remove(){if(!this.parentElement)return;const a=this.parentElement.children,i=a.indexOf(this);if(i>=0)a.splice(i,1);this.parentElement=null}
 click(){return this.onclick?.()}
 focus(){}pause(){}
}
function harness(options={}){
 const refs=new Map();
 const n=(tag,id='')=>new FakeNode(tag,id,refs);
 for(const m of html.matchAll(/\bid="([^"]+)"/g))if(!refs.has(m[1]))n('div',m[1]);
 const dom={
  body:n('body'),head:n('head'),getElementById:id=>refs.get(id)||null,
  createElement:tag=>n(tag),createElementNS:(ns,tag)=>n(tag),addEventListener(){}
 };
 const store=new Map(),storage={
  getItem:key=>store.has(key)?store.get(key):null,
  setItem:(key,val)=>store.set(key,val),
  removeItem:key=>store.delete(key)
 };
 const brands=catalog.map(x=>({id:x.id,name:x.name,category:x.category,domain:x.domain||null,
   dining_id:x.dining_id||null,featured:!!x.featured}));
 let requests=[];
 const fetch=async(url,opts={})=>{
  requests.push({url:String(url),method:opts.method||'GET'});
  const endpoint=String(url);
  let json;
  if(endpoint.includes('/api/brands?'))json={status:'ok',brands};
  else if(endpoint.includes('/api/store-offers?'))json=options.offerResponse||{
   status:'ok',checked_at:new Date().toISOString(),
   best_online_code:null,best_discovered_offer:null,verified_checkout_offer:null,offers:[],
   sources:{public_feed:'ok'},store_specific_barcode_available:false,
   source_links:[{label:'Official Walmart site',url:'https://walmart.com',kind:'official'}],
   warning:'No authorized barcode'
  };
  else if(endpoint.includes('/api/dining/evaluate'))json={status:'ok',eligibility:{
   ranked_offers:[],best_combination:null,order_context:{barcode:{message:'Opaque code'}}}};
  else json={status:'ok',reported_prices:[],product:{title:'Test product'}};
  return {ok:true,status:200,json:async()=>json};
 };
 const events={};
 const window={scrollTo(){},confirm:()=>true,prompt:()=>{},JsBarcode:null};
 const ctx={document:dom,window,navigator:{clipboard:{writeText:async()=>{}}},fetch,
   localStorage:storage,URL,URLSearchParams,Blob,Intl,Date,Math,JSON,Number,String,
   AbortController,setTimeout:(..._)=>1,clearTimeout(){},console,
   requestAnimationFrame:()=>1,cancelAnimationFrame(){}};
 vm.runInNewContext(source,ctx,{filename:'scansave/index.html'});
 return {refs,get:id=>refs.get(id),store,requests,ctx};
}
async function flush(){for(let i=0;i<12;i++)await Promise.resolve()}
test('premium frontend loads a searchable real 1000+ brand index and official logos/fallback',async()=>{
 assert.ok(catalog.length>=1000);
 assert.match(html,/black\/navy|#050912|#0c1730/i);
 assert.match(html,/SCAN FOR COUPONS/);
 assert.doesNotMatch(html,/id="foodScanQR"/);
 const h=harness();await flush();
 assert.ok(h.get('brandGrid').children.length>=40);
 assert.ok(h.get('categoryBar').children.length>=12);
 assert.ok(h.get('directoryCount').textContent.includes(catalog.length.toLocaleString('en-US')));
 assert.ok(h.get('brandGrid').children[0].children.some(x=>x.className.includes('logo')));
});
test('main store scan shows a real sourced code but no fake barcode for unverified offers',async()=>{
 const offer={status:'ok',checked_at:new Date().toISOString(),verified_checkout_offer:null,
  best_online_code:null,best_discovered_offer:{
   id:'public1',title:'Unverified test promo',code:'MAYBE10',
   terms:'Check at checkout.',eligibility:'unverified',source_url:'https://partners.clickwise.net/deal/a'},
  offers:[{id:'public1',title:'Unverified test promo',code:'MAYBE10',eligibility:'unverified',
   terms:'Check at checkout.',source_url:'https://partners.clickwise.net/deal/a'}],
  sources:{public_feed:'ok'},source_links:[{label:'Official store',kind:'official',url:'https://walmart.com'}]};
 const h=harness({offerResponse:offer});await flush();
 h.get('brandSearch').value='Walmart';h.get('brandSearch').oninput({target:h.get('brandSearch')});
 assert.ok(h.get('brandGrid').children.length);
 await h.get('brandGrid').children[0].click();
 assert.equal(h.get('storeName').textContent,'Walmart');
 await h.get('scanCoupons').click();
 assert.equal(h.get('offersContainer').hidden,false);
 assert.ok(h.get('bestOffer').children.length);
 const main=h.get('bestOffer').children[0];
 assert.ok(main.children.some(x=>x.tagName==='DIV'&&x.className==='code'));
 assert.ok(!main.children.some(x=>x.tagName==='SVG'));
 assert.match(main.children.map(x=>x.textContent).join(' '),/No authorized checkout barcode/);
});
test('actual purchase savings are retained in existing lifetime ledger',async()=>{
 const h=harness();await flush();
 h.get('brandSearch').value='Target';h.get('brandSearch').oninput({target:h.get('brandSearch')});
 h.get('brandGrid').children[0].click();
 h.get('regularAmount').value='49.98';h.get('paidAmount').value='43.98';h.get('receiptConfirmed').checked=true;
 h.get('saveReceipt').click();
 const entries=JSON.parse(h.store.get('ss-purchases-v1')||'[]');
 assert.equal(entries.length,1);
 assert.equal(entries[0].saved,6);
 h.get('navSavings').click();
 assert.equal(h.get('lifetimeSaved').textContent,'$6.00');
 assert.equal(h.get('yearSaved').textContent,'$6.00');
});
test('restaurant matcher exists only under optional Details',async()=>{
 const h=harness();await flush();
 h.get('brandSearch').value="McDonald's";h.get('brandSearch').oninput({target:h.get('brandSearch')});
 h.get('brandGrid').children[0].click();
 assert.equal(h.get('diningAdvanced').hidden,false);
 assert.equal(h.get('advancedDetails').open,false);
 h.get('backStores').click();
 h.get('brandSearch').value='Home Depot';h.get('brandSearch').oninput({target:h.get('brandSearch')});
 h.get('brandGrid').children[0].click();
 assert.equal(h.get('diningAdvanced').hidden,true);
});
