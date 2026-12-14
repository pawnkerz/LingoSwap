'use strict';
const http = require('node:http');
const comparison=require('./compare');
const dining=require('./dining');
const diningOffers=require('./dining-offers');
const storeDiscovery=require('./store-discovery');
const account=require('./accounts');
const accountRoutes=require('./account-routes');
const offerRules=require('./offer-rules');
const { URL } = require('node:url');
const PORT = Number(process.env.PORT || 10000);
const ORIGIN = 'https://scansave-beta.onrender.com';
const UA = 'ScanSaveBeta/0.3 (public barcode lookup; https://scansave-beta.onrender.com)';
const cache = new Map();
const requestLog = new Map();
const accountRateLog=new Map();
const msDay = 86400000;
let upcLastRequest=0,upcCooldownUntil=0,upcDailyCount=0,upcDayKey='';
function limitUPCRequests(){
  const now=Date.now(),day=new Date(now).toISOString().slice(0,10);
  if(day!==upcDayKey){upcDayKey=day;upcDailyCount=0;upcCooldownUntil=0}
  if(now<upcCooldownUntil||now-upcLastRequest<11000||upcDailyCount>=90){
    const e=new Error('UPC_SOURCE_LIMIT');e.status=429;throw e;
  }
  upcLastRequest=now;upcDailyCount++;
}
function json(res,status,data,origin){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':origin==='https://scansave-beta.onrender.com'?ORIGIN:ORIGIN,'Vary':'Origin','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
function codeOK(s){return /^\d{8,14}$/.test(s||'')}
function text(s,n=180){return String(s==null?'':s).slice(0,n).trim()}
function usdPrice(p){return Number.isFinite(Number(p))&&Number(p)>0?Math.round(Number(p)*100)/100:null}
async function requestJSON(url, timeout=5500,headers={}){
  const ac=new AbortController();const timer=setTimeout(()=>ac.abort(),timeout);
  try{
   const r=await fetch(url,{headers:{'Accept':'application/json','User-Agent':UA,...headers},signal:ac.signal,redirect:'error'});
   if(!r.ok){const e=new Error('SOURCE_HTTP_'+r.status);e.status=r.status;throw e}
   const raw=await r.text();if(raw.length>2500000)throw new Error('SOURCE_TOO_LARGE');
   return JSON.parse(raw);
  }finally{clearTimeout(timer)}
}
function cached(key,ttl,producer){
 const e=cache.get(key);if(e&&e.exp>Date.now())return e.pending||Promise.resolve(e.data);
 const pending=Promise.resolve().then(producer).then(data=>{cache.set(key,{data,exp:Date.now()+ttl});return data}).catch(err=>{cache.delete(key);throw err});
 cache.set(key,{pending,exp:Date.now()+15000});if(cache.size>500)cache.delete(cache.keys().next().value);
 return pending;
}
async function catalog(code){
 try{
  const body=await cached('upc:'+code,4*3600000,async()=>{
   limitUPCRequests();
   try{return await requestJSON('https://api.upcitemdb.com/prod/trial/lookup?upc='+encodeURIComponent(code),6500)}
   catch(e){if(e.status===429)upcCooldownUntil=Date.now()+15*60000;throw e}
  });
  const item=Array.isArray(body.items)?body.items.find(i=>[i.ean,i.upc,i.gtin].map(String).some(v=>v.replace(/^0+/,'')===code.replace(/^0+/,''))):null;
  if(!item)return {status:'not_found',product:null,offers:[]};
  const now=Date.now();
  const offers=(Array.isArray(item.offers)?item.offers:[]).flatMap(o=>{
   const price=usdPrice(o.price),updated=Number(o.updated_t)*1000;
   let u;try{u=new URL(o.link)}catch{return []}
   if(u.protocol!=='https:'||!['www.upcitemdb.com','upcitemdb.com'].includes(u.hostname))return [];
   if(!price||!Number.isFinite(updated)||updated<=0||updated>now+msDay||now-updated>30*msDay)return [];
   if(/out.of.stock|unavailable/i.test(o.availability||''))return [];
   if(o.currency&&!['USD','$'].includes(o.currency.toUpperCase()))return [];
   const list=usdPrice(o.list_price);
   return [{
    merchant:text(o.merchant,70),title:text(o.title,160),price,prior_listed_price:list&&list>price?list:null,
    last_updated:new Date(updated).toISOString().slice(0,10),url:u.href,
    currency:o.currency||'unspecified',price_kind:'unconfirmed_merchant_listing',
    currency_note:o.currency?'USD quoted by source':'Currency not specified by source; verify USD with merchant'
   }];
  }).sort((a,b)=>a.price-b.price).slice(0,12);
  const title=text(item.title,170),brand=text(item.brand,100);
  const image=Array.isArray(item.images)?item.images.find(x=>/^https:\/\//.test(x)):null;
  return {status:'ok',product:{title,brand,image,code},offers};
 }catch(err){return {status:err.status===429?'rate_limited':'unavailable',product:null,offers:[]}}
}
async function openPrices(code){
 try{
  const params=new URLSearchParams({product_code:code,currency:'USD',order_by:'-date',size:'25'});
  const response=await cached('prices:'+code,3600000,()=>requestJSON('https://prices.openfoodfacts.org/api/v1/prices?'+params.toString(),6500));
  const now=Date.now();const items=(Array.isArray(response.items)?response.items:[]).flatMap(p=>{
    const price=usdPrice(p.price);const age=Date.parse(p.date+'T00:00:00Z');
    const loc=p.location||{},country=text(loc.osm_address_country||loc.country,90);
    if(!price||p.currency!=='USD'||!Number.isFinite(age)||age>now+msDay||now-age>180*msDay)return [];
    if(country&&!/^(united states|united states of america|usa|us)$/i.test(country))return [];
    const before=usdPrice(p.price_without_discount);
    return [{price,currency:'USD',date:p.date,store:text(loc.osm_name||loc.osm_brand||'Location unlisted',100),city:text(loc.osm_address_city,80),price_without_discount:before&&before>price?before:null,kind:'crowdsourced_historical_observation',verified_current:false}];
  }).slice(0,15);
  return {status:'ok',observations:items,records_reported:Number(response.total)||0};
 }catch(err){return {status:'unavailable',observations:[]}}
}
async function lookup(code){
 const [c,p]=await Promise.all([catalog(code),openPrices(code)]);
 return {code,lookup_status:c.status,price_status:p.status,product:c.product,merchant_listings:c.offers,historical_prices:p.observations,
  disclaimers:['Merchant prices are reported listings, not guaranteed checkout prices.','Crowdsourced prices are dated observations, not live store shelf prices.','No automatic coupon redemption is available.'],
  providers:[{name:'UPCitemdb',status:c.status},{name:'Open Prices',status:p.status}],last_checked:new Date().toISOString()};
}

/* Product-specific coupon adapter. All codes must come from an authenticated provider,
   and only provider-verified recent codes may appear as VERIFIED. */
const STORE_DIRECTORY=require('./stores.json');
const SUPPORTED_HOSTS=[...new Set(STORE_DIRECTORY.map(s=>s.domain).filter(d=>/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)))];
function parseRetailerURL(value){
 try{
  if(typeof value!=='string'||value.length>1800)return null;
  const u=new URL(value);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!u.pathname||u.pathname==='/')return null;
  const hostname=u.hostname.toLowerCase();
  if(!SUPPORTED_HOSTS.some(d=>hostname===d||hostname.endsWith('.'+d)))return null;
  // Strip tracking/query data; provider docs recommend canonical stable product URLs.
  return u.origin+u.pathname;
 }catch{return null}
}
function validHTTPS(value){
 try{
  const url=new URL(value);
  return url.protocol==='https:'&&url.hostname&&!url.username&&!url.password?url.href:null;
 }catch{return null}
}
function normalizeSovrn(raw){
 if(!raw||typeof raw!=='object'||!Array.isArray(raw.coupons)||!raw.scan||typeof raw.scan.verification_active!=='boolean'){
  return {status:'unavailable',sources_checked:0,offers:[],provider:'Sovrn',message:'Coupon provider returned an unexpected response'};
 }
 const scan=raw.scan,now=Date.now();
 const recent=[],older=[],seen=new Set();
 for(const c of raw.coupons){
  if(!c||typeof c!=='object'||c.verified!==true)continue;
  const href=validHTTPS(c.affiliated_url);
  if(!href||typeof c.code!=='string'||!c.code.trim())continue;
  const verifiedMillis=Date.parse(c.verified_at);
  if(!Number.isFinite(verifiedMillis)||verifiedMillis>now+msDay)continue;
  const daysOld=Math.floor((now-verifiedMillis)/msDay);
  const code=text(c.code,80);
  const id=text(c.id||code,110);
  const dedup=id+'|'+code;
  if(seen.has(dedup))continue;seen.add(dedup);
  const currency=c.currency==='USD'?'USD':null;
  const before=currency?usdPrice(c.original_price):null;
  const after=currency?usdPrice(c.price_with_code):null;
  const difference=before!==null&&after!==null&&before>after?Math.round((before-after)*100)/100:null;
  const row={
   id,code,title:'Verified promo code: '+code,
   description:text(c.code_description||'Product-specific promo code. Confirm eligibility at retailer checkout.',280),
   url:href,provider:'Sovrn',merchant:text(raw.merchant?.group_name||raw.merchant?.domain,120),
   currency:c.currency||null,verified:true,verified_at:new Date(verifiedMillis).toISOString(),
   verified_days_ago:daysOld,channel:'online_promo_code',original_price:before,price_with_code:after,
   potential_online_savings:difference,
   requires_checkout_confirmation:true,
   auto_redeemable:false
  };
  // Verification may have become stale: do not promote old codes as actively verified.
  if(daysOld<=30)recent.push(row);
  else older.push({...row,verified:false,stale:true,title:'Previously verified promo code: '+code});
 }
 recent.sort((a,b)=>((b.potential_online_savings||0)-(a.potential_online_savings||0)));
 const pending=scan.verification_active===true;
 const retry=Math.min(86400,Math.max(60,Number(scan.when_to_check_back)||3600));
 return {
  status:pending?'pending_verification':recent.length?'ok':'no_verified_offers',
  sources_checked:pending?0:1,
  offers:recent.slice(0,20),
  stale_candidates:older.slice(0,10),
  provider:'Sovrn',
  merchant:text(raw.merchant?.group_name||raw.merchant?.domain,120),
  verification_in_progress:pending,
  when_to_check_back:pending?retry:null,
  checked_at:new Date(now).toISOString(),
  message:pending?'The provider is still testing possible codes; no complete no-offers conclusion yet.'
    :'Coupon results apply to the supplied online product URL only. Confirm code eligibility at checkout.'
 };
}
async function couponOffers(productURL){
 const key=process.env.SOVRN_SECRET_KEY,apiKey=process.env.SOVRN_SITE_API_KEY;
 if(!key||!apiKey){
  return {status:'not_configured',sources_checked:0,offers:[],provider:'Sovrn',
   message:'Product-specific coupon verification requires a Sovrn-approved account and server-side keys.'};
 }
 const url=parseRetailerURL(productURL);
 if(!url){
  return {status:'product_url_required',sources_checked:0,offers:[],provider:'Sovrn',
   message:'Enter a canonical product page URL from one of the supported retailers.'};
 }
 try{
  const params=new URLSearchParams({api_key:apiKey,product_url:url,include_unverified:'false'});
  const raw=await cached('sovrn:'+url,1200000,
   ()=>requestJSON('https://viglink.io/coupons/product?'+params.toString(),8500,{'Authorization':'secret '+key}));
  const result=normalizeSovrn(raw);
  return {...result,product_url:url};
 }catch(e){
  return {status:e.status===401?'authorization_required':'unavailable',sources_checked:0,offers:[],
   provider:'Sovrn',message:'Verified coupon source could not complete the request.'};
 }
}


/* No-key deal discovery. This public feed contains merchant-wide promotions, NOT
   UPC-matched coupons, and is always kept separate from verified product codes. */
function cleanName(value){return String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,'')}
function merchantForDeal(raw){
 const name=text(raw.merchant?.name||raw.merchant_name||raw.program?.name||raw.program_name||raw.brand||'',100);
 const label=cleanName(name);
 return STORE_DIRECTORY.find(s=>cleanName(s.name)===label||cleanName(s.domain)===label)||null;
}
function normalizePublicDeals(raw,productName,selectedStores){
 if(!raw||!Array.isArray(raw.results))return {status:'unavailable',offers:[]};
 const now=Date.now(),wanted=new Set((selectedStores||[]).filter(s=>SUPPORTED_HOSTS.includes(s.domain)).map(s=>s.id));
 const all=!wanted.size,queryWords=text(productName,150).toLowerCase().split(/[^a-z0-9]+/).filter(w=>w.length>4);
 const output=[];
 for(const item of raw.results.slice(0,150)){
  if(!item||typeof item.title!=='string')continue;
  const store=merchantForDeal(item);
  if(!store)continue;
  if(!all&&!wanted.has(store.id))continue;
  // With all stores selected, show only title matches instead of unrelated merchant ads.
  if(all&&(!queryWords.length||!queryWords.some(w=>item.title.toLowerCase().includes(w))))continue;
  const expiry=Date.parse(item.valid_until||'');
  if(Number.isFinite(expiry)&&expiry<now)continue;
  let url;
  try{
   url=new URL(item.url||'', 'https://partners.clickwise.net');
   if(url.protocol!=='https:'||url.hostname!=='partners.clickwise.net')continue;
  }catch{continue}
  output.push({
   id:text(item.id,80),store:store.name,title:text(item.title,150),description:text(item.description||'',250),
   code:text(item.code||'',70),url:url.href,expires_at:Number.isFinite(expiry)?new Date(expiry).toISOString():null,
   provider:'Clickwise public deals',verified_for_product:false,
   kind:'merchant_wide_candidate',
   disclosure:'Merchant promotion only. Product eligibility and checkout redemption are not verified.',
   auto_redeemable:false
  });
  if(output.length>=10)break;
 }
 return {status:'ok',offers:output};
}
async function discoverPublicDeals(productName,selection){
 try{
  const raw=await cached('clickwise:public:en',10*60000,()=>requestJSON('https://partners.clickwise.net/api/v1/deals/?lang=en&page_size=50',6500));
  const selected=String(selection||'all')==='all'?[]:String(selection).split(',').map(id=>STORE_DIRECTORY.find(s=>s.id===id)).filter(Boolean);
  return normalizePublicDeals(raw,productName,selected);
 }catch(e){return {status:'unavailable',offers:[]}}
}

const server=http.createServer(async(req,res)=>{
 const host=new URL(req.url||'/', 'http://localhost');
 const origin=req.headers.origin||'';
 if(req.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,PATCH,DELETE,OPTIONS','Access-Control-Allow-Headers':'Content-Type,Authorization','Vary':'Origin'});res.end();return}
 if(host.pathname.startsWith('/api/auth/')){
  const rawIP=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'unknown').split(',')[0].trim();
  // Only a derived opaque key is retained in memory. No full address, email or token logged.
  const key=require('node:crypto').createHash('sha256').update(rawIP).digest('hex');
  const at=Date.now(),windowMs=host.pathname==='/api/auth/signup'?600000:60000,
   limit=host.pathname==='/api/auth/signup'?5:host.pathname==='/api/auth/signin'?10:100;
  let entry=accountRateLog.get(key+host.pathname)||{at,used:0};
  if(at-entry.at>windowMs)entry={at,used:0};
  entry.used++;accountRateLog.set(key+host.pathname,entry);
  if(entry.used>limit){json(res,429,{error:'TRY_AGAIN_LATER'},origin);return}
  if(accountRateLog.size>8000)accountRateLog.clear();
 }
 if(await accountRoutes.handler(req,res,host,origin,json))return;
 const isDiningEvaluation=host.pathname==='/api/dining/evaluate'&&req.method==='POST';
 if(req.method!=='GET'&&!isDiningEvaluation){json(res,405,{error:'METHOD_NOT_ALLOWED'},origin);return}
 if(host.pathname==='/health'){json(res,200,{ok:true,app:'ScanSave API',
 brand_directory_size:storeDiscovery.records.length,
 premium_store_flow_version:'3.0',
 account:account.status(),
 verified_checkout_barcode_provider:'not_connected',
 comparison_connectors:comparison.RETAILERS.length,
 dining_chains:dining.CHAINS.length,
 dining_evaluation_version:'1.0',
 dining_supported_linear_barcodes:['UPC-A','UPC-E','EAN-8','EAN-13','Code 128'],
 dining_checkout_verification:'not_connected',
 dining_mode:'fast_food_beta',
 dining_offer_verification:'official_public_pages_and_separate_unverified_leads',
 comparison_price_sources:['Open Prices','UPCitemdb'],
 retailer_product_page_reader:'robots-respecting structured data, requires exact barcode',coupon_provider_configured:!!(process.env.SOVRN_SECRET_KEY&&process.env.SOVRN_SITE_API_KEY),
 coupon_provider:'Sovrn product promo codes',coupon_source_status:(process.env.SOVRN_SECRET_KEY&&process.env.SOVRN_SITE_API_KEY)?'configured':'approval_or_keys_required',
 supported_retailer_urls:SUPPORTED_HOSTS.length,price_sources:['UPCitemdb','Open Prices']},origin);return}
 if(!['/api/lookup','/api/offers','/api/compare','/api/retailer-page','/api/dining/chains','/api/dining/search','/api/dining/evaluate','/api/brands','/api/store-offers'].includes(host.pathname)){json(res,404,{error:'NOT_FOUND'},origin);return}
 const ip=String(req.headers['x-forwarded-for']||req.socket.remoteAddress||'anonymous').split(',')[0].trim();
 const t=Date.now();let record=requestLog.get(ip)||{t,used:0};if(t-record.t>60000)record={t,used:0};record.used++;requestLog.set(ip,record);
 if(record.used>20){json(res,429,{error:'RATE_LIMITED'},origin);return}
 if(requestLog.size>10000)requestLog.clear();
 // Product, dining and offer lookups require an authenticated account. Only the
 // directory and health endpoints remain publicly readable.
 const protectedSearch=new Set(['/api/lookup','/api/offers','/api/compare','/api/retailer-page',
  '/api/dining/search','/api/dining/evaluate']);
 if(protectedSearch.has(host.pathname)){
  if(!(await account.init())){json(res,503,{error:'ACCOUNT_SERVICE_UNAVAILABLE'},origin);return}
  const signedIn=await account.session(account.bearer(req.headers.authorization));
  if(!signedIn){json(res,401,{error:'SIGN_IN_REQUIRED'},origin);return}
 }
 try{
  if(host.pathname==='/api/brands'){
   const q=text(host.searchParams.get('q')||'',80),category=text(host.searchParams.get('category')||'All',45);
   const result=storeDiscovery.listBrands({q,category,offset:Number(host.searchParams.get('offset')||0),limit:Number(host.searchParams.get('limit')||48)});
   json(res,200,{status:'ok',...result},origin);return;
  }
  if(host.pathname==='/api/store-offers'){
   if(!(await account.init())){json(res,503,{error:'ACCOUNT_SERVICE_UNAVAILABLE',account:account.status()},origin);return}
   const user=await account.session(account.bearer(req.headers.authorization));
   if(!user){json(res,401,{error:'SIGN_IN_REQUIRED'},origin);return}
   const storeId=text(host.searchParams.get('store_id')||'',90);
   const zip=text(host.searchParams.get('zip')||user.address.postal_code,10);
   const productURL=text(host.searchParams.get('product_url')||'',1800);
   const selected=storeDiscovery.records.find(s=>s.id===storeId);
   if(!selected){json(res,404,{error:'STORE_NOT_FOUND'},origin);return}
   if(productURL){
    let parsed;
    try{parsed=new URL(productURL)}catch{json(res,400,{error:'INVALID_PRODUCT_URL'},origin);return}
    const domain=selected.domain;
    if(!domain||parsed.protocol!=='https:'||!(parsed.hostname===domain||parsed.hostname.endsWith('.'+domain))){
     json(res,400,{error:'PRODUCT_URL_MUST_MATCH_SELECTED_STORE'},origin);return;
    }
   }
   const result=await cached('store-discovery-v2:'+storeId+':'+zip+':'+productURL,6*60000,
    ()=>storeDiscovery.discoverStore({
      id:storeId,zip,productURL
    },{
      dining:dining.discover,
      retail:discoverPublicDeals,
      product:productURL?couponOffers:null
    }));
   // Personalized coupons are always queried only for the authenticated user.
   // Public cached responses must never contain user coupons or addresses.
   const own=await account.listCoupons(user.id,storeId);
   const myCoupons=own.filter(x=>!x.valid_until||String(x.valid_until).slice(0,10)>=new Date().toISOString().slice(0,10))
    .map(x=>({
     id:x.id,store_id:storeId,title:x.title,code:x.code||null,
     code_origin:'user',source_type:'user_added',source:'Customer-provided paper/mail coupon',
     source_checked_at:x.created_at,eligibility:'unverified',
     expires_at:x.valid_until||null,terms:x.terms||'Present original physical coupon and verify with cashier.',
     channel:x.channel||'unknown',min_spend:x.min_spend||null,
     discount_type:x.discount_type,discount_value:x.discount_value,
     location_zip:x.store_zip||null,
     rules_complete:false,rules:{minimum_spend:x.min_spend||null,
      channels:x.channel&&x.channel!=='unknown'&&x.channel!=='any'?[x.channel]:[],
      zips:x.store_zip?[x.store_zip]:[],one_per_order:true,stack_with:[]},
     checkout_confirmed:false,auto_applied:false,
     redemption:{type:x.code?'code':'original_paper_coupon',
      code:x.code||null,barcode:null,message:'Customer supplied this coupon. Retailer approval and redemption were not verified.'}
    }));
   const enriched={
    ...result,
    offers:[...result.offers,...myCoupons],
    best_discovered_offer:result.best_discovered_offer||myCoupons[0]||null,
    user_coupons_count:myCoupons.length,
    location_context:{source:host.searchParams.has('zip')?'optional_override':'saved_profile',postal_code:zip,
     state:user.address.state,city:user.address.city,
     branch_verified:false,tax_rate_verified:false,geocoding_available:false},
    source_adapters:Array.isArray(result.source_adapters)?result.source_adapters.slice():[],
    saved_address_applied:true,
    verified_usable_count:result.verified_usable_count||0,
    store_specific_barcode_available:false
   };
   enriched.source_adapters.push({id:'paper_coupons',status:'searched',checked_at:new Date().toISOString(),
    result_count:myCoupons.length,method:'private_account_db',reason:'User-supplied coupons, never presumed redeemable'});
   const subtotal=host.searchParams.get('subtotal')||null;
   const channel=host.searchParams.get('channel')||null;
   const member=host.searchParams.get('membership');
   enriched.matching=offerRules.rank(enriched.offers,{
    store_id:storeId,zip,state:user.address.state,subtotal,channel,
    membership:member==='yes'?true:member==='no'?false:null
   });
   json(res,200,enriched,origin);return;
  }
  if(isDiningEvaluation){
   if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json')){
    json(res,415,{error:'JSON_BODY_REQUIRED'},origin);return;
   }
   // Never persist or log raw order/receipt barcode content. Cap request size
   // and do not include raw payload in errors or responses.
   let body='',overSize=false;
   for await (const chunk of req){
    body+=chunk.toString('utf8');
    if(body.length>24000){overSize=true;break}
   }
   if(overSize){json(res,413,{error:'REQUEST_TOO_LARGE'},origin);return}
   let input;
   try{input=JSON.parse(body)}catch{json(res,400,{error:'INVALID_JSON'},origin);return}
   if(!input||typeof input!=='object'||Array.isArray(input)){
    json(res,400,{error:'INVALID_ORDER_CONTEXT'},origin);return;
   }
   const chain=dining.chainFor(input.restaurant_id);
   if(!chain){json(res,400,{error:'SUPPORTED_RESTAURANT_REQUIRED'},origin);return}
   const menu=text(input.menu||'',100);
   const searchTerm=menu||(Array.isArray(input.items)?input.items.slice(0,4).map(x=>text(x.name,40)).filter(Boolean).join(' '):'');
   const result=await dining.discover({chainId:chain.id,menu:searchTerm,zip:input.zip||''});
   const evaluated=diningOffers.matchAndRank(result.offers,{...input,restaurant_id:chain.id},new Date());
   json(res,200,{
    status:'ok',chain:result.chain,checked_at:result.checked_at,
    official_check_status:result.official_check_status,public_feed_status:result.public_feed_status,
    sources_checked:{official:result.official_check_status,public_feed:result.public_feed_status},
    source_links:result.links,eligibility:evaluated,
    warnings:[
     'An offer displayed by a public page does not confirm eligibility for this order or location.',
     'No restaurant checkout API is connected. ScanSave does not redeem or generate restaurant codes.',
     'Receipt/order barcodes are restaurant-specific and are not automatically decoded.',
     'Any calculated totals exclude taxes, tip, delivery and checkout fees.'
    ]
   },origin);return;
  }
  if(host.pathname==='/api/dining/chains'){
   const q=text(host.searchParams.get('q')||'',100),category=text(host.searchParams.get('category')||'all',45);
   const chains=dining.allChains(q,category);
   json(res,200,{status:'ok',phase:'fast_food',count:chains.length,
    chains,restaurant_expansion:'planned',checked_at:new Date().toISOString()},origin);return;
  }
  if(host.pathname==='/api/dining/search'){
   const chainId=text(host.searchParams.get('chain')||'',90),
    menu=text(host.searchParams.get('menu')||'',100),
    zip=text(host.searchParams.get('zip')||'',15);
   if(!chainId){json(res,400,{error:'CHAIN_REQUIRED'},origin);return}
   const result=await dining.discover({chainId,menu,zip});
   json(res,result.status==='chain_not_found'?404:200,result,origin);return;
  }
  if(host.pathname==='/api/compare'){
   const code=host.searchParams.get('code')||'';
   if(!codeOK(code)){json(res,400,{error:'INVALID_BARCODE'},origin);return}
   const data=await cached('comparison-source:'+code,120000,()=>lookup(code));
   const result=comparison.buildCompareResult(data,{
    code,stores:host.searchParams.get('stores')||'all',
    name:host.searchParams.get('name')||data.product?.title||'',
    baseline_price:host.searchParams.get('baseline_price')||''
   });
   const productURL=host.searchParams.get('product_url');
   if(productURL){
    result.retailer_page=await comparison.lookupRetailerPage(code,productURL);
    // Page price is a separate verified-GTIN source, never injected into guaranteed savings.
   }
   json(res,200,result,origin);return;
  }
  if(host.pathname==='/api/retailer-page'){
   const code=host.searchParams.get('code')||'';
   if(!codeOK(code)){json(res,400,{error:'INVALID_BARCODE'},origin);return}
   const url=host.searchParams.get('product_url')||'';
   const result=await comparison.lookupRetailerPage(code,url);
   json(res,200,result,origin);return;
  }
  if(host.pathname==='/api/lookup'){const code=host.searchParams.get('code')||'';if(!codeOK(code)){json(res,400,{error:'INVALID_BARCODE'},origin);return}
   const data=await lookup(code);json(res,200,data,origin);return}
  const [result,other]=await Promise.all([couponOffers(host.searchParams.get('product_url')||''),discoverPublicDeals(host.searchParams.get('q')||'',host.searchParams.get('stores')||host.searchParams.get('store')||'all')]);json(res,200,{...result,related_deals:other.offers,related_deal_feed_status:other.status},origin);
 }catch(e){json(res,503,{error:'DATA_SOURCES_UNAVAILABLE'},origin)}
});
if(require.main===module){account.init().then(()=>server.listen(PORT,'0.0.0.0',()=>console.log('ScanSave API listening on '+PORT)))}
module.exports={server,normalizeSovrn,parseRetailerURL,couponOffers,STORE_DIRECTORY,normalizePublicDeals,comparison,dining,diningOffers,storeDiscovery};
