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
const groups=['All','Shopping','Grocery','Dining','Fast food','Restaurants','Coffee','Pharmacy','Electronics','Home','Apparel','Fuel','Travel','Beauty','Automotive','Pets','Toys','Theme parks'];
const ALIASES={
 walmart:['wal mart','wal-mart','supercenter'],target:['target circle','target store'],
 amazon:['amazon prime','amazon shopping'],cvs:['cvs pharmacy','drugstore'],
 walgreens:['walgreens pharmacy','drugstore'],kroger:['groceries','grocery'],
 homedepot:['home depot','home improvement'],bestbuy:['best buy','electronics'],
 mcdonalds:['mcdonalds','mcdonald s','fastfood','restaurant'],footlocker:['foot locker'],
 nike:['nike shoes','sneakers']
};
const CATEGORY_TERMS={'Grocery':['groceries','supermarket','food market'],
 'Restaurants':['restaurant','dine in','sit down','food'],
 'Fast food':['fastfood','quick service','burger','takeaway'],
 'Pharmacy':['pharmacy','pharmacies','drugstore','drug store','chemists'],
 'Fuel':['gas','gas station','gas stations','petrol','fuel'],Automotive:['auto parts','car parts','car store'],
 Travel:['flight','hotel','airline','vacation','resort'],Apparel:['shoes','sneakers','clothes','fashion'],
 'Toys':['toy','toys','games'],'Theme parks':['theme park','amusement park','attraction']};
const canonical=q=>String(q||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
function searchScore(row,q){
 if(!q)return 0;
 const normalized=canonical(q),name=canonical(row.name),
 aliases=[...(ALIASES[row.id]||[]),...(row.aliases||[])].map(canonical),
 category=categoryOf(row),cat=[category,...(CATEGORY_TERMS[category]||[])].map(canonical);
 if(name===normalized||aliases.includes(normalized))return 100;
 if(name.startsWith(normalized)||aliases.some(a=>a.startsWith(normalized)))return 90;
 if(name.includes(normalized)||aliases.some(a=>a.includes(normalized)))return 75;
 if(cat.some(x=>x===normalized))return 30;
 return 0;
}
const groupMap={
 'Big box':'Shopping','Warehouse':'Shopping','Marketplace':'Shopping','Discount':'Shopping',
 'Pharmacy & beauty':'Pharmacy','Clothing':'Apparel','Auto':'Automotive',
 'Fast casual':'Dining','Sandwiches':'Dining','Pizza':'Restaurants','Home & hardware':'Home'
};
function categoryOf(row){return groupMap[row.category]||row.category||'Shopping'}
const featured=records.filter(x=>x.featured);
function listBrands({q='',category='All',offset=0,limit=48}={}){
 q=String(q||'').trim().slice(0,80);
 category=String(category||'All').slice(0,45);
 offset=Math.max(0,Math.min(10000,Number(offset)||0));
 limit=Math.max(1,Math.min(2500,Number(limit)||48));
 const found=records.filter(row=>(category==='All'||categoryOf(row)===category)&&(!q||searchScore(row,q)>0));
 found.sort((a,b)=>(q?searchScore(b,q)-searchScore(a,q):0)||
  ((b.featured?1:0)-(a.featured?1:0))||a.name.localeCompare(b.name,'en'));
 return {count:found.length,total:records.length,offset,limit,categories:groups,
   brands:found.slice(offset,offset+limit).map(safeBrand)};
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
 const checkedAt=new Date().toISOString();
 const source_adapters=[
  {id:'official_retailer_api',status:'not_connected',checked_at:null,result_count:0,reason:'Retailer credentials or partner API not configured'},
  {id:'merchant_official_deals',status:'link_only',checked_at:null,result_count:0,reason:'Official offer links provided; not automatically fetched unless permitted restaurant adapter supports it'},
  {id:'affiliate_product_codes',status:services.product?'attempting':'not_connected',checked_at:services.product?checkedAt:null,result_count:0,
   reason:services.product?'Exact product URL supplied for optional approved provider check':'Exact product URL and approved provider credentials required'},
  {id:'public_merchant_feed',status:services.retail?'attempting':'not_connected',checked_at:services.retail?checkedAt:null,result_count:0,reason:services.retail?'Limited public merchant feed; merchant matching required':'No general public merchant source integrated'},
  {id:'restaurant_official_page',status:services.dining&&store.dining_id?'attempting':'not_applicable',checked_at:services.dining&&store.dining_id?checkedAt:null,result_count:0,
   reason:'Permitted official restaurant page; robots and availability restrictions apply'},
  {id:'retailer_app_loyalty',status:'not_connected',checked_at:null,result_count:0,reason:'No private account OAuth or merchant approval'},
  {id:'merchant_checkout_barcode',status:'not_connected',checked_at:null,result_count:0,reason:'No authorized checkout barcode provider'},
  {id:'nearby_branch_eligibility',status:'not_connected',checked_at:null,result_count:0,reason:'Postal region available but no verified nearby-location inventory or geocoding feed'},
  {id:'tax_quote',status:'not_connected',checked_at:null,result_count:0,reason:'No address-specific tax API configured'}
 ];
 const source=(id,status,count,reason)=>{const row=source_adapters.find(x=>x.id===id);if(row){row.status=status;row.checked_at=checkedAt;row.result_count=count||0;if(reason)row.reason=reason}};
 const candidates=[];
 const deps={dining:services.dining||null,retail:services.retail||null,product:services.product||null};
 const jobs=[];
 const chain=!!store.dining_id;
 if(chain&&deps.dining){
  jobs.push(Promise.resolve().then(()=>deps.dining({chainId:store.dining_id,menu:'',zip:validFiveZip(zip)}))
   .then(result=>{
    signal.official=result.official_check_status||'unavailable';
    signal.public_feed=result.public_feed_status||'unavailable';
    source('restaurant_official_page',signal.official==='checked'?'searched':signal.official==='not_permitted_or_unavailable'?'restricted':'unavailable',
      result.offers?.filter(x=>x.source==='official_chain_page').length||0);
    source('public_merchant_feed',signal.public_feed==='ok'?'searched':'unavailable',
      result.offers?.filter(x=>x.source==='public_merchant_feed').length||0);
    for(const o of Array.isArray(result.offers)?result.offers:[]){
     candidates.push(normalizeCandidate(o,{kind:o.source==='official_chain_page'?'official':'public',store,provider:o.source}));
    }
   }).catch(()=>{signal.official='unavailable';signal.public_feed='unavailable';source('restaurant_official_page','error',0);source('public_merchant_feed','error',0)}));
 }else if(deps.retail&&store.source==='curated'&&!chain){
  jobs.push(Promise.resolve().then(()=>deps.retail('',store.id)).then(result=>{
   signal.public_feed=result.status||'unavailable';
   source('public_merchant_feed',result.status==='ok'?'searched':'unavailable',result.offers?.length||0);
   for(const o of Array.isArray(result.offers)?result.offers:[]){
    candidates.push(normalizeCandidate(o,{kind:'public',store,provider:o.provider||'Public merchant feed'}));
   }
  }).catch(()=>{signal.public_feed='unavailable';source('public_merchant_feed','error',0)}));
 }else{
  signal.public_feed='not_connected';
  signal.official='not_connected';
 }
 if(productURL&&deps.product){
  jobs.push(Promise.resolve().then(()=>deps.product(productURL)).then(result=>{
   signal.product_code=result.status||'unavailable';
   source('affiliate_product_codes',result.status==='ok'?'searched':result.status==='not_configured'?'credentials_missing':'unavailable',
    result.offers?.filter(o=>o.verified===true).length||0);
   for(const o of Array.isArray(result.offers)?result.offers:[]){
    if(o.verified===true)candidates.push(normalizeCandidate(o,{kind:'online_verified',store,provider:'Sovrn'}));
   }
  }).catch(()=>{signal.product_code='unavailable';source('affiliate_product_codes','error',0)}));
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
  source_adapters,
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
module.exports={records,searchScore,canonical,listBrands,safeBrand,links,uniqueAndRank,normalizeCandidate,discoverStore,isAuthorizedBarcode,OFFICIAL_SAVINGS_PAGES};
