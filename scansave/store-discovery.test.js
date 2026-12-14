'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const d=require('./store-discovery');
test('directory contains at least 1,000 unique, real indexed brand entries',()=>{
 assert.ok(d.records.length>=1000);
 const result=d.listBrands({limit:2500});
 assert.equal(result.count,d.records.length);
 assert.equal(result.brands.length,d.records.length);
 assert.equal(new Set(result.brands.map(b=>b.id)).size,result.brands.length);
 assert.ok(result.categories.includes('Fuel'));
 assert.ok(result.categories.includes('Travel'));
 assert.ok(result.brands.every(b=>b.name&&b.category));
});
test('search and category filters support 1900-brand client experience',()=>{
 const w=d.listBrands({q:'Walmart'});assert.ok(w.brands.some(b=>b.name==='Walmart'));
 const fuel=d.listBrands({category:'Fuel',limit:2500});assert.ok(fuel.count>=30);
 assert.ok(fuel.brands.every(b=>b.category==='Fuel'));
 const travel=d.listBrands({category:'Travel',limit:2500});assert.ok(travel.count>=30);
 assert.equal(d.listBrands({q:'veryunlikelyrandombrandaccccc'}).count,0);
});
test('only known official website domains are allowed on brand cards',()=>{
 const known=d.listBrands({q:'Target'}).brands.find(x=>x.name==='Target');
 assert.equal(known.domain,'target.com');
 assert.equal(known.has_official_domain,true);
 const unknown=d.records.find(x=>x.source==='NSI'&&!x.domain);
 assert.ok(unknown);
 assert.equal(d.safeBrand(unknown).has_official_domain,false);
 assert.ok(!d.safeBrand(unknown).domain);
});
test('official and external search links use HTTPS and do not invent official site domains',()=>{
 const target=d.records.find(r=>r.id==='target');
 assert.ok(d.links(target,'98338').some(l=>l.kind==='official'&&(new URL(l.url).hostname==='target.com'||new URL(l.url).hostname.endsWith('.target.com'))));
 assert.ok(d.links(target,'98338').every(l=>l.url.startsWith('https://')));
 const unknown=d.records.find(r=>r.source==='NSI'&&!r.domain);
 const result=d.links(unknown,'bad');
 assert.ok(!result.some(x=>x.kind==='official'));
 assert.ok(result.some(x=>x.label.includes('Find official')));
});
test('public promo code lead cannot become a checkout-eligible barcode',()=>{
 const store=d.records.find(x=>x.id==='walmart');
 const candidate=d.normalizeCandidate({
  id:'p1',title:'Example 15% off',code:'POTENTIAL15',url:'https://partners.clickwise.net/deal/p1',
  barcode_presentation:{format:'code_128',value:'NOT-A-REAL-ISSUED-CODE',issued_by_merchant:true}
 },{kind:'public',store});
 assert.equal(candidate.eligibility,'unverified');
 assert.equal(candidate.redemption.type,'code');
 assert.equal(candidate.redemption.barcode,null);
 assert.equal(d.isAuthorizedBarcode(candidate),false);
});
test('provider-tested online code still requires merchant checkout validation',()=>{
 const store=d.records.find(x=>x.id==='target');
 const offer=d.normalizeCandidate({
  id:'c1',title:'Promo on selected product',code:'SAVE10',url:'https://redirect.viglink.com/p',
  verified_at:new Date().toISOString(),original_price:45,price_with_code:40
 },{kind:'online_verified',store});
 assert.equal(offer.eligibility,'provider_verified_online');
 assert.equal(offer.potential_online_savings,5);
 assert.equal(offer.checkout_confirmed,false);
 assert.equal(offer.redemption.barcode,null);
});
test('expired public coupons never appear in available results',()=>{
 const store=d.records[0];
 const item=d.normalizeCandidate({title:'Expired coupon',url:'https://partners.clickwise.net/deal/0',
  valid_until:new Date(Date.now()-86400000).toISOString()}, {kind:'public',store});
 assert.equal(item,null);
});
test('merchants without connected coupon feeds return honest no-offer status',async()=>{
 const unsupported=d.records.find(x=>x.source==='NSI'&&!x.domain);
 const result=await d.discoverStore({id:unsupported.id},{});
 assert.equal(result.status,'ok');
 assert.equal(result.verified_checkout_offer,null);
 assert.equal(result.verified_usable_count,0);
 assert.equal(result.store_specific_barcode_available,false);
 assert.ok(result.source_links.some(x=>x.kind==='search'));
});
test('retailer deal feed preserves code and source but never asserts acceptance',async()=>{
 const result=await d.discoverStore({id:'walmart'},{retail:async()=>({
  status:'ok',offers:[{id:'trial',title:'Public coupon candidate',code:'MAYBE10',
    url:'https://partners.clickwise.net/deal/trial',verified_for_product:false}]
 })});
 assert.equal(result.offers.length,1);
 assert.equal(result.offers[0].code,'MAYBE10');
 assert.equal(result.offers[0].checkout_confirmed,false);
 assert.equal(result.offers[0].redemption.barcode,null);
 assert.equal(result.verified_checkout_offer,null);
});
test('official advertised restaurant offer is not a guaranteed location-specific coupon',async()=>{
 const result=await d.discoverStore({id:'mcdonalds'},{
  dining:async()=>({official_check_status:'checked',public_feed_status:'unavailable',offers:[
   {id:'o1',title:'Officially advertised meal promotion',source:'official_chain_page',checked_at:new Date().toISOString(),
    source_url:'https://www.mcdonalds.com/us/en-us/deals.html',
    conditions:'At participating restaurants'}
  ]})
 });
 assert.equal(result.offers.length,1);
 assert.equal(result.offers[0].eligibility,'advertised_eligibility_unconfirmed');
 assert.equal(result.verified_usable_count,0);
});
test('cannot promote third-party offer to merchant authorized barcode via flags',()=>{
 assert.equal(d.isAuthorizedBarcode({source_type:'public_coupon_feed',partner_authorized:true,checkout_eligible:true,
  redeemable_barcode:{format:'code_128',value:'ATTEMPT123',issued_by_merchant:true},
  verified_at:new Date().toISOString()}),false);
});

test('mainstream brands are instantly searchable before applying display pagination',()=>{
 for(const query of ['Walmart','wal mart','Target','amazon','footlocker','Foot Locker','Nike','McDonalds','CVS','Walgreens','Kroger']){
  const rows=d.listBrands({q:query,limit:5,offset:0}).brands;
  assert.ok(rows.length>0,'Missing '+query);
 }
 for(const query of ['groceries','pharmacies','restaurants','gas stations','theme parks','toys','auto parts']){
  assert.ok(d.listBrands({q:query,limit:5}).count>0,'Missing category synonym: '+query);
 }
});
test('all directory categories, including toys and theme parks, remain accessible',()=>{
 for(const c of ['Shopping','Grocery','Dining','Fast food','Restaurants','Coffee','Pharmacy','Electronics',
  'Home','Apparel','Fuel','Travel','Automotive','Toys','Theme parks']){
  assert.ok(d.listBrands({category:c}).count>0,c);
 }
});
test('adapter diagnostics distinguish actual source checks from link-only and not connected',async()=>{
 const out=await d.discoverStore({id:'walmart'},{retail:async()=>({status:'ok',offers:[]})});
 assert.ok(out.source_adapters.some(x=>x.id==='public_merchant_feed'&&x.status==='searched'));
 assert.ok(out.source_adapters.some(x=>x.id==='merchant_official_deals'&&x.status==='link_only'));
 assert.ok(out.source_adapters.some(x=>x.id==='merchant_checkout_barcode'&&x.status==='not_connected'));
 assert.equal(out.verified_checkout_offer,null);
});
