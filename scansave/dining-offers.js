'use strict';
/*
 Restaurant barcodes and offer matcher.
 Every merchant integration must independently authorize item/receipt/offer mappings.
 A UPC/EAN identifies a trade item, not a restaurant order or a usable coupon.
 Code 128 payloads are merchant-defined unless a partner publishes a decoder.
 No provider currently confirms live checkout eligibility for this MVP.
*/
const MAX_OFFERS=60,MAX_ITEMS=30,MAX_SUBTOTAL_CENTS=5000000;
const DAY=86400000;
const toText=(v,max=180)=>String(v==null?'':v).trim().slice(0,max);
const toCents=v=>{
 if(v==null||v==='')return null;
 const n=Number(v);
 return Number.isFinite(n)&&n>=0&&n<=MAX_SUBTOTAL_CENTS/100?Math.round(n*100):null;
};
function gtinCheck(value){
 if(!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(value))return false;
 const a=value.split('').map(Number);
 const chk=a.pop();
 const sum=a.reverse().reduce((s,x,i)=>s+x*(i%2===0?3:1),0);
 return (10-sum%10)%10===chk;
}
function inspectBarcode(value,format=''){
 const v=toText(value,140),type=toText(format,30).toLowerCase().replace(/[- ]/g,'_');
 if(!v)return {status:'none',symbology:null,context_type:'missing',is_identified:false};
 const gtinType=['ean_8','ean_13','upc_a','upc_e','ean8','ean13','upca','upce'].includes(type);
 const code128=['code_128','code128','gs1_128'].includes(type);
 const numericGTIN=gtinCheck(v);
 if(gtinType&&!numericGTIN){
  // UPC-E is compressed and requires a validated expansion, not a naive checksum check.
  return {status:'format_unverified',symbology:type,context_type:'unknown',is_identified:false,
   message:'Barcode format could not be validated as a standard GTIN. Enter the printed number and verify it against the restaurant or package.'};
 }
 if(numericGTIN&&(gtinType||!type))return {
  status:'recognized_format',symbology:type||({8:'ean_8',12:'upc_a',13:'ean_13',14:'gtin_14'}[v.length]||'gtin'),
  context_type:'item_gtin_unmapped',is_identified:false,gtin:v,
  message:'Valid product identifier format. This does not identify a restaurant order, offer eligibility, or item without a mapped product catalog.'};
 if(code128||(!type&&v.length<=100)){
  return {status:'recognized_format',symbology:type||'unknown_linear',context_type:'opaque_merchant_payload',
   is_identified:false,message:'Merchant-defined barcode. Without a participating restaurant decoder or verified offer record, order and coupon contents cannot be determined.'};
 }
 return {status:'unsupported',symbology:type||null,context_type:'unknown',is_identified:false,
  message:'Only standard linear UPC/EAN/Code 128 restaurant codes are supported in this mode.'};
}
function normalizeContext(input={}){
 const items=(Array.isArray(input.items)?input.items:[]).slice(0,MAX_ITEMS).map((it,i)=>({
  id:toText(it.id||('item-'+i),65),name:toText(it.name,130),
  gtin:gtinCheck(toText(it.gtin,14))?toText(it.gtin,14):null,
  quantity:Math.max(1,Math.min(99,Math.floor(Number(it.quantity)||1))),
  unit_price_cents:toCents(it.unit_price)
 }));
 const rawSubtotal=toCents(input.subtotal);
 const full=items.length>0&&items.every(i=>i.unit_price_cents!==null);
 const fromItems=full?items.reduce((s,it)=>s+it.quantity*it.unit_price_cents,0):null;
 const subtotal=rawSubtotal!==null?rawSubtotal:fromItems;
 const localDatetime=/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(input.local_datetime||'')?input.local_datetime:null;
 const zip=/^\d{5}$/.test(input.zip||'')?input.zip:null;
 const channel=['in_store','drive_thru','pickup','delivery','mobile_order'].includes(input.channel)?input.channel:null;
 const membership=typeof input.membership==='boolean'?input.membership:null;
 return {restaurant_id:toText(input.restaurant_id,65),items,subtotal_cents:subtotal,
  zip,store_id:toText(input.store_id,70)||null,channel,membership,
  local_datetime:localDatetime,
  order_at_iso:typeof input.order_at_iso==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(input.order_at_iso)&&Number.isFinite(Date.parse(input.order_at_iso))?
   new Date(input.order_at_iso).toISOString():null,
  barcode:inspectBarcode(input.barcode,input.barcode_format),
  // No raw receipt, order ID or personal barcode is echoed in result.
  has_scanned_barcode:!!toText(input.barcode),
  provided_offer_code:toText(input.promo_code,80)||null,
  known_item_subtotal:full,
  subtotal_consistent:rawSubtotal===null||fromItems===null||rawSubtotal===fromItems
 };
}
function normalizeOffer(raw,restaurantId){
 const source=raw.source==='official_chain_page'?'official_public':
  raw.source==='public_merchant_feed'?'public_coupon_page':
  ['authorized_restaurant_api','official_public','public_coupon_page'].includes(raw.source)?raw.source:'unverified';
 const r=raw.rules&&typeof raw.rules==='object'?raw.rules:{};
 const discount=raw.discount&&typeof raw.discount==='object'?raw.discount:{};
 const allowedTypes=['fixed','percent','bundle_fixed','bogo'];
 const kind=allowedTypes.includes(discount.type)?discount.type:null;
 const amount=Number(discount.amount);
 const verifiedRules=(raw.rules_complete===true && (source==='authorized_restaurant_api'||source==='official_public'));
 const offeredAt=toText(raw.checked_at||raw.verified_at,50)||null;
 const ids=Array.isArray(r.item_ids)?r.item_ids.map(x=>toText(x,65)).filter(Boolean).slice(0,20):[];
 return {
  id:toText(raw.id,100)||('candidate-'+toText(raw.title,60)),
  restaurant_id:toText(raw.chain_id||raw.restaurant_id||restaurantId,65),
  title:toText(raw.title,160),description:toText(raw.conditions||raw.description,400),
  source_type:source,source_url:toText(raw.source_url,900),observed_at:offeredAt,
  offer_type:raw.kind||'unknown',verification_status:raw.verification||'unverified',
  code:toText(raw.code,80)||null,
  code_is_restaurant_issued:raw.code_is_restaurant_issued===true&&source==='authorized_restaurant_api'&&verifiedRules,
  // Only authorized restaurant integrations may confirm an existing offer barcode.
  // A third-party coupon listing cannot claim the barcode is restaurant issued.
  barcode_presentation:raw.barcode_presentation&&raw.barcode_presentation.issued_by_restaurant===true&&
   source==='authorized_restaurant_api'&&verifiedRules?
   {format:toText(raw.barcode_presentation.format,20),value:toText(raw.barcode_presentation.value,100),issued_by_restaurant:true}:null,
  automatic_discount:raw.automatic_discount===true&&source==='authorized_restaurant_api'&&verifiedRules,
  rules_complete:verifiedRules,
  rules:{
   min_spend_cents:toCents(r.minimum_spend),max_discount_cents:toCents(r.max_discount),
   item_ids:ids,quantity:Math.max(1,Math.min(99,Math.floor(Number(r.quantity)||1))),
   channels:Array.isArray(r.channels)?r.channels.slice(0,8).filter(x=>typeof x==='string'):[],
   locations:Array.isArray(r.locations)?r.locations.slice(0,60).map(x=>toText(x,70)):[],
   requires_membership:r.requires_membership===true,
   valid_from:toText(r.valid_from||raw.valid_from,30)||null,
   valid_until:toText(r.valid_until||raw.valid_until,30)||null,
   days:Array.isArray(r.days)?r.days.filter(Number.isInteger).filter(n=>n>=0&&n<=6):[],
   start_time:/^\d\d:\d\d$/.test(r.start_time||'')?r.start_time:null,
   end_time:/^\d\d:\d\d$/.test(r.end_time||'')?r.end_time:null,
   usage_limit:toText(r.usage_limit,90)||null,
   restrictions:toText(r.restrictions||raw.conditions,400),
   group:toText(r.stack_group||raw.stack_group,80)||'unspecified',
   stack_with:Array.isArray(r.stack_with)?r.stack_with.map(x=>toText(x,100)).slice(0,20):[],
   one_per_order:r.one_per_order!==false
  },
  discount:kind?{type:kind,amount:Number.isFinite(amount)&&amount>=0?amount:null,
   percent_cap_cents:toCents(discount.percent_cap),
   bundle_price_cents:toCents(discount.bundle_price),
   item_ids:Array.isArray(discount.item_ids)?discount.item_ids.map(x=>toText(x,65)).slice(0,15):[]}:null
 };
}
function parseLocalDate(v){if(!v)return null;const t=Date.parse(v.length===10?v+'T00:00:00Z':v);
 return Number.isFinite(t)?t:null}
function evaluateOffer(o,ctx,atDate=new Date()){
 const failed=[],missing=[];
 const addFail=s=>{if(!failed.includes(s))failed.push(s)};
 const addMissing=s=>{if(!missing.includes(s))missing.push(s)};
 if(ctx.restaurant_id!==o.restaurant_id)addFail('Different restaurant');
 if(!ctx.subtotal_consistent)addMissing('Entered subtotal does not match item quantities and unit prices');
 if(!o.rules_complete)addMissing('Full promotion rules not available from an approved source');
 if(!o.observed_at)addMissing('No verified source-check date');
 else{
  const age=Date.parse(o.observed_at);
  if(!Number.isFinite(age)||age>atDate.getTime()+DAY||atDate.getTime()-age>7*DAY)
   addMissing('Promotion source has not been recently verified');
 }
 const rules=o.rules,now=ctx.local_datetime||atDate.toISOString().slice(0,16);
 const day=now.slice(0,10),hhmm=now.slice(11,16);
 const from=rules.valid_from,to=rules.valid_until;
 if(from&&day<from.slice(0,10))addFail('Offer not active yet');
 if(to&&day>to.slice(0,10))addFail('Offer expired');
 if((from&&from.includes('T'))||(to&&to.includes('T'))){
  if(!ctx.order_at_iso)addMissing('Order time zone required for exact expiration');
  else{
   const instant=Date.parse(ctx.order_at_iso);
   if(from&&from.includes('T')&&Number.isFinite(Date.parse(from))&&instant<Date.parse(from))addFail('Offer not active at selected time');
   if(to&&to.includes('T')&&Number.isFinite(Date.parse(to))&&instant>Date.parse(to))addFail('Offer expired at selected time');
  }
 }
 if(!to)addMissing('Expiration not verified');
 if(rules.days.length){
  if(!ctx.local_datetime)addMissing('Local order date/time required');
  else {const weekday=new Date(day+'T12:00:00Z').getUTCDay();if(!rules.days.includes(weekday))addFail('Outside eligible weekdays')}
 }
 if(rules.start_time||rules.end_time){
  if(!ctx.local_datetime)addMissing('Local order time required');
  else{
   const t=hhmm,lower=rules.start_time,upper=rules.end_time;
   const wraps=lower&&upper&&lower>upper;
   if(wraps?!(t>=lower||t<=upper):((lower&&t<lower)||(upper&&t>upper)))addFail('Outside eligible hours');
  }
 }
 if(rules.channels.length){
  if(!ctx.channel)addMissing('Order channel required');
  else if(!rules.channels.includes(ctx.channel))addFail('Order channel excluded');
 }else if(!o.rules_complete)addMissing('Ordering channel rules unknown');
 if(rules.locations.length){
  if(!ctx.zip&&!ctx.store_id)addMissing('Restaurant location required');
  else if(!rules.locations.includes(ctx.zip)&&!rules.locations.includes(ctx.store_id))addFail('Restaurant location excluded');
 }else if(!o.rules_complete)addMissing('Participating locations unknown');
 if(rules.requires_membership){
  if(ctx.membership===null)addMissing('Loyalty membership status required');
  else if(!ctx.membership)addFail('Membership required');
 }
 if(rules.min_spend_cents!==null){
  if(ctx.subtotal_cents===null)addMissing('Order subtotal required');
  else if(ctx.subtotal_cents<rules.min_spend_cents)addFail('Minimum subtotal not met');
 }else if(!o.rules_complete)addMissing('Minimum-spend rules unknown');
 const required=[...new Set([...rules.item_ids,...(o.discount?.item_ids||[])])];
 if(required.length){
  if(!ctx.items.length)addMissing('Order items required');
  else if(!required.every(id=>ctx.items.some(i=>(i.id===id||i.gtin===id)&&i.quantity>=rules.quantity)))addFail('Required items or quantities missing');
 }else if(!o.rules_complete)addMissing('Eligible item list unknown');
 if(o.offer_type==='public_promo_candidate')addMissing('Public coupon listing not independently verified for this order');
 if(o.code&&!o.code_is_restaurant_issued)addMissing('Promo code not verified as restaurant issued');
 if(!o.discount||o.discount.amount===null&&o.discount.type!=='bundle_fixed')addMissing('Discount amount and calculation unverified');
 const savings=calculateSavings(o,ctx);
 if(savings===null)addMissing('Cannot calculate savings from verified order subtotal and offer price');
 return {
  ...o,eligibility:failed.length?'ineligible':missing.length?'needs_verification':'matches_published_rules',
  failure_reasons:failed,unknown_requirements:missing,
  possible_savings_cents:failed.length?null:savings,
  // Saving a coupon has never demonstrated actual checkout redemption.
  expected_savings_cents:failed.length||missing.length?null:savings,
  final_estimated_subtotal_cents:!failed.length&&!missing.length&&savings!==null?Math.max(0,ctx.subtotal_cents-savings):null,
  checkout_confirmed:false,
  redemption: o.automatic_discount?'Restaurant API reports eligible automatic promotion; verify it appears in checkout':
    o.barcode_presentation?'Present the original restaurant-issued barcode; acceptance is not confirmed':
    o.code?'Enter this sourced promotional code in restaurant checkout; acceptance is not confirmed':
    'Open the official restaurant app or source page to activate the offer, if eligible'
 };
}
function calculateSavings(o,ctx){
 const total=ctx.subtotal_cents;
 if(total===null||!o.discount||!ctx.subtotal_consistent)return null;
 const d=o.discount;
 let saving=null;
 const scope=[...new Set([...o.rules.item_ids,...(d.item_ids||[])])];
 const relevant=scope.length?ctx.items.filter(i=>scope.includes(i.id)||scope.includes(i.gtin)):ctx.items;
 const scopedTotal=scope.length?
  (relevant.length>0&&relevant.every(i=>i.unit_price_cents!==null)?
   relevant.reduce((s,i)=>s+i.unit_price_cents*i.quantity,0):null):total;
 if(d.type==='fixed'&&Number.isFinite(d.amount)&&d.amount>=0&&scopedTotal!==null)
  saving=Math.min(scopedTotal,Math.round(d.amount*100));
 else if(d.type==='percent'&&Number.isFinite(d.amount)&&d.amount>=0&&d.amount<=100&&scopedTotal!==null){
  saving=Math.round(scopedTotal*d.amount/100);
  if(d.percent_cap_cents!==null)saving=Math.min(saving,d.percent_cap_cents);
 }else if(d.type==='bundle_fixed'&&d.bundle_price_cents!==null&&ctx.known_item_subtotal&&scope.length&&scopedTotal!==null){
  saving=Math.max(0,scopedTotal-d.bundle_price_cents);
 }else if(d.type==='bogo'){
  const item=relevant.find(i=>i.unit_price_cents!==null&&i.quantity>=2&&scope.length>0);
  if(item)saving=item.unit_price_cents*Math.floor(item.quantity/2);
 }
 if(saving===null)return null;
 if(o.rules.max_discount_cents!==null)saving=Math.min(saving,o.rules.max_discount_cents);
 return Math.min(total,Math.max(0,saving));
}
const POLICIES={
 // https://www.mcdonalds.com/us/en-us/terms-and-conditions.html
 mcdonalds:{max_offers_per_order:1,source:'https://www.mcdonalds.com/us/en-us/terms-and-conditions.html',description:'McDonald’s generally permits one deal per restaurant visit.'},
 // https://www.wendys.com/rewards
 wendys:{max_offers_per_order:2,source:'https://www.wendys.com/rewards',description:'Wendy’s permits one reward plus one offer per order; category and account eligibility must be proven.'}
};
function pairAllowed(a,b,ctx){
 // Without an explicit sequential-discount rule, combining percentage or bundle
 // effects can overstate savings even when the restaurant allows both offers.
 if(a.discount?.type!=='fixed'||b.discount?.type!=='fixed')return false;
 if(ctx.restaurant_id==='mcdonalds')return false;
 if(ctx.restaurant_id==='wendys'){
  const types=[a.offer_type,b.offer_type].sort().join('/');
  if(types!=='loyalty_reward/retailer_offer')return false;
 }
 if(a.rules.one_per_order||b.rules.one_per_order)return false;
 if(!a.rules.stack_with.includes(b.id)||!b.rules.stack_with.includes(a.id))return false;
 if(a.rules.group===b.rules.group)return false;
 // If two offer item scopes overlap, require a separate source rule, not inferred stacking.
 if(a.rules.item_ids.some(x=>b.rules.item_ids.includes(x)))return false;
 return true;
}
function bestCombinations(evaluated,ctx){
 const possible=evaluated.filter(o=>o.eligibility==='matches_published_rules'&&o.expected_savings_cents!==null&&o.expected_savings_cents>0).slice(0,MAX_OFFERS);
 // A known singleton with all verified published rules is still estimated until checkout.
 const max=POLICIES[ctx.restaurant_id]?.max_offers_per_order||1;
 const groups=possible.map(o=>[o]);
 if(max>1){
  for(let i=0;i<possible.length;i++)for(let j=i+1;j<possible.length;j++){
   const a=possible[i],b=possible[j];
   if(pairAllowed(a,b,ctx))groups.push([a,b]);
  }
 }
 const ranked=groups.map(items=>{
  const saved=items.reduce((s,x)=>s+x.expected_savings_cents,0);
  const cap=Math.min(ctx.subtotal_cents||0,saved);
  return {offer_ids:items.map(x=>x.id),titles:items.map(x=>x.title),
   estimated_savings_cents:cap,final_estimated_subtotal_cents:Math.max(0,(ctx.subtotal_cents||0)-cap),
   confirmed_at_checkout:false,stacking_status:items.length>1?'allowed_by_explicit_source_rules':'single_offer',
   limitations:'Calculation from sourced rules only; restaurant checkout must confirm eligibility, stackability, taxes and fees.'};
 }).sort((a,b)=>b.estimated_savings_cents-a.estimated_savings_cents);
 return ranked.slice(0,12);
}
function matchAndRank(raw,contextInput,now=new Date()){
 const ctx=normalizeContext(contextInput);
 const all=(Array.isArray(raw)?raw:[]).slice(0,MAX_OFFERS)
  .map(o=>normalizeOffer(o,ctx.restaurant_id)).map(o=>evaluateOffer(o,ctx,now));
 const weight={matches_published_rules:0,needs_verification:1,ineligible:2};
 all.sort((a,b)=>(weight[a.eligibility]-weight[b.eligibility])||
  ((b.expected_savings_cents||0)-(a.expected_savings_cents||0))||a.title.localeCompare(b.title));
 const combos=bestCombinations(all,ctx);
 const matchedItem=ctx.barcode.gtin&&ctx.items.find(i=>i.gtin===ctx.barcode.gtin);
 if(matchedItem){
  ctx.barcode={...ctx.barcode,context_type:'matched_user_entered_item',
   is_identified:true,item_id:matchedItem.id,
   message:"The barcode matches an item GTIN entered in this order. Restaurant menu identity and promotion eligibility remain unverified."};
 }
 const mapped=all.find(o=>o.barcode_presentation&&ctx.has_scanned_barcode&&o.barcode_presentation.value===toText(contextInput.barcode,100));
 if(mapped){ctx.barcode={...ctx.barcode,context_type:'restaurant_issued_offer_record',
  is_identified:true,offer_id:mapped.id};}
 return {
  eligibility_version:'1.0',evaluated_at:now.toISOString(),
  order_context:{restaurant_id:ctx.restaurant_id,zip:ctx.zip,store_id:ctx.store_id,
   channel:ctx.channel,membership:ctx.membership,local_datetime:ctx.local_datetime,
   subtotal_cents:ctx.subtotal_cents,subtotal_consistent:ctx.subtotal_consistent,items:ctx.items,
   barcode:ctx.barcode,has_scanned_barcode:ctx.has_scanned_barcode},
  ranked_offers:all,ranked_combinations:combos,
  best_combination:combos[0]||null,
  stacking_policy:POLICIES[ctx.restaurant_id]||{max_offers_per_order:1,source:null,
   description:'Stacking not documented by a verified restaurant source; no combinations assumed.'},
  definitely_redeemable_count:0,checkout_verified:false,
  interpretation:combos.length?'Estimates are based on published, complete offer rules. Checkout confirmation remains mandatory.':
   'No currently sourced offer has enough verified order, item, location, date and stacking rules for a reliable discount total.',
  privacy:'Raw receipt/order barcode content was not saved or echoed by this response.'
 };
}
module.exports={gtinCheck,inspectBarcode,normalizeContext,normalizeOffer,evaluateOffer,calculateSavings,
 matchAndRank,bestCombinations,pairAllowed,POLICIES};
