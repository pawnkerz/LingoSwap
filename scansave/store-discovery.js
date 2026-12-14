'use strict';
/* ScanSave store-first discovery. No synthetic barcodes or unsupported redemption claims.
 * Directory metadata is not evidence of live offer availability or active trading status.
 */
const index=require('./brand-directory.json');
const {URL}=require('node:url');
const records=index.records;
const byId=new Map(records.map(row=>[row.id,row]));
const OFFICIAL_SAVINGS_PAGES=Object.freeze({
 walmart:'https://www.walmart.com/shop/deals',
 target:'https://www.target.com/c/top-deals/bdi/target-circle/-/N-4xw74Zuj3xg',
 kroger:'https://www.kroger.com/savings/cl/coupons/',
 walgreens:'https://www.walgreens.com/offers/offers.jsp',
 cvs:'https://www.cvs.com/extracare/overview',
 costco:'https://www.costco.com/o/-/warehouse-savings',
 lowes:'https://www.lowes.com/l/savings/coupons',
 bestbuy:'https://www.bestbuy.com/deal-of-the-day',
 homedepot:'https://www.homedepot.com/daily-deals',
 safeway:'https://www.safeway.com/loyalty/coupons-deals',
 albertsons:'https://www.albertsons.com/loyalty/coupons-deals'
});
const groups=['All','Shopping','Grocery','Dining','Fast food','Restaurants','Coffee','Pharmacy','Electronics','Home','Apparel','Fuel','Travel','Beauty','Automotive','Pets'];
const groupMap={
 'Big box':'Shopping','Warehouse':'Shopping','Marketplace':'Shopping','Discount':'Shopping',
 'Pharmacy & beauty':'Pharmacy','Clothing':'Apparel','Auto':'Automotive',
 'Fast casual':'Dining','Sandwiches':'Dining','Pizza':'Restaurants','Home & hardware':'Home'
};
function categoryOf(row){return groupMap[row.category]||row.category||'Shopping'}
const featured=records.filter(x=>x.featured);
function listBrands({q='',category='All',offset=0,limit=48}={}){
 q=String(q||'').toLocaleLowerCase().trim().slice(0,80);
 category=String(category||'All').slice(0,45);
 offset=Math.max(0,Math.min(10000,Number(offset)||0));
 limit=Math.max(1,Math.min(2500,Number(limit)||48));
 const words=q.split(/\s+/).filter(Boolean);
 const found=records.filter(row=>(category==='All'||categoryOf(row)===category)&&
  (!words.length||words.every(word=>row.name.toLocaleLowerCase().includes(word))));
 found.sort((a,b)=>{
  const ap=a.featured?1:0,bp=b.featured?1:0;
  if(ap!==bp)return bp-ap;
  // For searches, exact names first, then recognizable prefix matches.
  if(q){
   const as=a.name.toLocaleLowerCase(),bs=b.name.toLocaleLowerCase();
   const ax=as===q?3:as.startsWith(q)?2:0,bx=bs===q?3:bs.startsWith(q)?2:0;
   if(ax!==bx)return bx-ax;
  }
  return a.name.localeCompare(b.name,'en');
 });
 return {count:found.length,total:records.length,offset,limit,
  categories:groups,brands:found.slice(offset,offset+limit).map(safeBrand)};
}
function safeBrand(row){
 if(!row)return null;
 return {id:row.id,name:row.name,category:categoryOf(row),
  domain:row.domain||null,dining_id:row.dining_id||null,featured:!!row.featured,
  source:row.source==='NSI'?'Name Suggestion Index':'Curated directory',
  has_official_domain:!!row.domain,
  offer_connection:row.dining_id?'public_restaurant_pages':row.source==='curated'?'public_deal_feed_when_supported':'directory_only'};
}
function validDomain(host){
 return typeof host==='string'&&/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)&&!host.includes('..');
}
function officialURL(row){
 return validDomain(row.domain)?'https://'+row.domain:null;
}
function validFiveZip(zip){return /^\d{5}$/.test(String(zip||''))?String(zip):''}
function links(row,zip){
 const name=row.name,domain=row.domain||'',z=validFiveZip(zip),suffix=z?' '+z:'';
 const chain=!!row.dining_id;
 const site=officialURL(row),verifiedDealsPage=OFFICIAL_SAVINGS_PAGES[row.id]||null;
 const officialLanding=chain&&row.deals_url?row.deals_url:verifiedDealsPage||site;
 const base=[
  {label:chain?'Official restaurant deals':verifiedDealsPage?'Official savings & coupons':site?'Official store website':'Find official store website',
   kind:officialLanding?'official':'search',url:officialLanding||
    'https://www.google.com/search?q='+encodeURIComponent(name+' official website')},
  {label:chain?'Rewards & app offers':'Store deals and coupons',kind:chain?'official':'search',
   url:chain&&row.rewards_url?row.rewards_url:'https://www.google.com/search?q='+encodeURIComponent((domain?'site:'+domain+' ':'')+name+' official deals coupons offers')},
  {label:'Current public coupon listings',kind:'search',url:'https://www.google.com/search?q='+encodeURIComponent(name+' coupons promo codes December 2026')},
  {label:'Coupons on RetailMeNot',kind:'search',url:'https://www.google.com/search?q='+encodeURIComponent('site:retailmenot.com '+name+' coupons')},
  {label:chain?'Combo meals & bundles':'Sales, bundles & clearance',kind:'search',
   url:'https://www.google.com/search?q='+encodeURIComponent(name+(chain?' combo meal deals bundles':' sales promotions bundles'))},
  {label:'Nearby deals'+(z?' · '+z:''),kind:'search',
   url:'https://www.google.com/search?q='+encodeURIComponent(name+suffix+' local coupons deals offers')}
 ];
 return base.filter(x=>{try{let u=new URL(x.url);return u.protocol==='https:'}catch{return false}});
}
function normalizeCandidate(raw,{kind,store,provider}){
 if(!raw||typeof raw!=='object')return null;
 const title=String(raw.title||'').trim().slice(0,160);
 if(!title)return null;
 const href=raw.source_url||raw.url;
 let link=null;
 try{const u=new URL(href);if(u.protocol==='https:'&&!u.username&&!u.password)link=u.href}catch{}
 if(!link)return null;
 const code=raw.code&&typeof raw.code==='string'?raw.code.trim().slice(0,85):null;
 let verifiedAt=raw.verified_at||raw.checked_at||null;
 if(verifiedAt&&!Number.isFinite(Date.parse(verifiedAt)))verifiedAt=null;
 const sourceType=kind==='online_verified'?'online_code_provider':kind==='official'?'official_public_page':'public_coupon_feed';
 const eligibility=kind==='online_verified'?'provider_verified_online':
  kind==='official'?'advertised_eligibility_unconfirmed':'unverified';
 const strength=kind==='online_verified'?3:kind==='official'?2:1;
 const original=Number(raw.original_price),discounted=Number(raw.price_with_code);
 const onlineSaving=kind==='online_verified'&&Number.isFinite(original)&&Number.isFinite(discounted)&&original>discounted?
  Math.round((original-discounted)*100)/100:null;
 const expiry=raw.valid_until||raw.expires_at||raw.rules?.valid_until||null;
 if(expiry&&Number.isFinite(Date.parse(expiry))&&Date.parse(expiry)<Date.now())return null;
 return {
  id:String(raw.id||sourceType+'-'+title).slice(0,120),
  store_id:store.id,title,source_type:sourceType,eligibility,
  code:code||null,code_origin:kind==='online_verified'?'provider':kind==='public'?'public_listing':null,
  source_url:link,source:raw.provider||provider||sourceType,
  source_checked_at:verifiedAt,
  expires_at:expiry||null,
  terms:String(raw.conditions||raw.description||'Confirm eligibility, participating location, account requirements and any minimum spend at checkout.').slice(0,430),
  channel:kind==='online_verified'?'online':'not_verified',
  potential_online_savings:onlineSaving,
  checkout_confirmed:false,auto_applied:false,
  redemption:{
    // Never use untrusted barcode_presentation or coupon-derived numeric strings.
    type:code?'code':'official_link',
    code:code||null,official_url:link,barcode:null,
    message:code?'Try this sourced code in the merchant checkout; acceptance is not guaranteed.':
      'Open the official source to activate or verify the offer. No barcode is available.'
  },
  _sort:strength
 };
}
function uniqueAndRank(rows){
 const seen=new Set();
 return rows.filter(Boolean).filter(x=>{
  const key=x.store_id+'|'+x.title.toLowerCase()+'|'+(x.code||'').toLowerCase();
  if(seen.has(key))return false;seen.add(key);return true
 }).sort((a,b)=>b._sort-a._sort||
  ((b.potential_online_savings||0)-(a.potential_online_savings||0))||
  a.title.localeCompare(b.title)).map(({_sort,...rest})=>rest).slice(0,30);
}
function isAuthorizedBarcode(offer){
 // Public feeds and manually supplied data never satisfy the authorization contract.
 return !!(offer&&offer.source_type==='authorized_merchant_api'&&offer.checkout_eligible===true&&
   offer.partner_authorized===true&&offer.redeemable_barcode&&
   ['code_128','ean_13','upc_a','ean_8'].includes(offer.redeemable_barcode.format)&&
   typeof offer.redeemable_barcode.value==='string'&&offer.redeemable_barcode.value.length>=5&&
   offer.redeemable_barcode.value.length<=100&&
   offer.redeemable_barcode.issued_by_merchant===true&&
   typeof offer.verified_at==='string'&&!Number.isNaN(Date.parse(offer.verified_at)));
}
async function discoverStore({id,zip='',productURL=''},services={}){
 const store=byId.get(String(id||''));if(!store)return {status:'store_not_found'};
 const details=safeBrand(store),signal={};
 const candidates=[];
 const deps={dining:services.dining||null,retail:services.retail||null,product:services.product||null};
 const jobs=[];
 const chain=!!store.dining_id;
 if(chain&&deps.dining){
  jobs.push(Promise.resolve().then(()=>deps.dining({chainId:store.dining_id,menu:'',zip:validFiveZip(zip)}))
   .then(result=>{
    signal.official=result.official_check_status||'unavailable';
    signal.public_feed=result.public_feed_status||'unavailable';
    for(const o of Array.isArray(result.offers)?result.offers:[]){
     candidates.push(normalizeCandidate(o,{kind:o.source==='official_chain_page'?'official':'public',store,provider:o.source}));
    }
   }).catch(()=>{signal.official='unavailable';signal.public_feed='unavailable'}));
 }else if(deps.retail&&store.source==='curated'&&!chain){
  jobs.push(Promise.resolve().then(()=>deps.retail('',store.id)).then(result=>{
   signal.public_feed=result.status||'unavailable';
   for(const o of Array.isArray(result.offers)?result.offers:[]){
    candidates.push(normalizeCandidate(o,{kind:'public',store,provider:o.provider||'Public merchant feed'}));
   }
  }).catch(()=>{signal.public_feed='unavailable'}));
 }else{
  signal.public_feed='not_connected';
  signal.official='not_connected';
 }
 if(productURL&&deps.product){
  jobs.push(Promise.resolve().then(()=>deps.product(productURL)).then(result=>{
   signal.product_code=result.status||'unavailable';
   for(const o of Array.isArray(result.offers)?result.offers:[]){
    if(o.verified===true)candidates.push(normalizeCandidate(o,{kind:'online_verified',store,provider:'Sovrn'}));
   }
  }).catch(()=>{signal.product_code='unavailable'}));
 }
 await Promise.all(jobs);
 const ranked=uniqueAndRank(candidates);
 const best=ranked.find(x=>x.eligibility==='provider_verified_online')||null;
 return {
  status:'ok',store:details,checked_at:new Date().toISOString(),
  verified_checkout_offer:null, // none from available feeds; do not manufacture
  best_online_code:best,
  best_discovered_offer:ranked[0]||null,
  offers:ranked,
  sources:signal,
  source_links:links(store,zip),
  verified_usable_count:0,
  store_specific_barcode_available:false,
  warning:ranked.length?
   'Offers are source leads, not confirmed for your account, store location, order or checkout. Only partner-authorized barcodes would be shown for scanning.':
   'No checkout-ready coupon was verified through connected sources. This does not mean the store has no other offers.',
  coverage:{
   brand_directory:'Name Suggestion Index and curated retailer links',
   live_provider_coverage:'limited',
   checkout_validation:false,
   store_location_verified:false,
   merchant_logo_from_official_domain:!!details.domain
  }
 };
}
module.exports={records,listBrands,safeBrand,links,uniqueAndRank,normalizeCandidate,discoverStore,isAuthorizedBarcode,OFFICIAL_SAVINGS_PAGES};
