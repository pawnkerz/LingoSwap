'use strict';
/* Deterministic store offer eligibility. No generative recommendations or guessed redemption.
 * User-captured paper coupons are not treated as merchant-verified, even when values are known.
 */
const STALE_MS=7*86400000;
function cents(x){if(x===''||x==null)return null;const n=Number(x);return Number.isFinite(n)&&n>=0&&n<=50000?Math.round(n*100):null}
function known(o){return o?.rules_complete===true&&['authorized_merchant_api','official_public_page','online_code_provider'].includes(o.source_type)}
function validity(o,ctx,now){
 const errors=[],unknown=[];
 const fail=x=>{if(!errors.includes(x))errors.push(x)};
 const missing=x=>{if(!unknown.includes(x))unknown.push(x)};
 if(!known(o))missing('Merchant offer restrictions not fully verified');
 if(o.store_id&&ctx.store_id&&o.store_id!==ctx.store_id)fail('Wrong merchant');
 const expires=o.expires_at||o.rules?.valid_until;
 if(expires){
  const d=Date.parse(String(expires).length===10?expires+'T23:59:59.999Z':expires);
  if(Number.isFinite(d)&&now.getTime()>d)fail('Expired');
 }else missing('Expiration unknown');
 const observed=o.verified_at||o.source_checked_at;
 if(!observed||!Number.isFinite(Date.parse(observed))||now.getTime()-Date.parse(observed)>STALE_MS)
  missing('Recent provider verification unavailable');
 const rules=o.rules||{};
 if(rules.minimum_spend!=null){
  const amount=cents(rules.minimum_spend);
  if(ctx.subtotal_cents===null)missing('Order subtotal required');
  else if(amount!==null&&ctx.subtotal_cents<amount)fail('Minimum spend not met');
 }else if(!known(o))missing('Minimums not verified');
 if(Array.isArray(rules.channels)&&rules.channels.length){
  if(!ctx.channel)missing('Ordering channel required');
  else if(!rules.channels.includes(ctx.channel))fail('Channel excluded');
 }
 if(Array.isArray(rules.zips)&&rules.zips.length){
  if(!ctx.zip)missing('ZIP or location required');
  else if(!rules.zips.includes(ctx.zip))fail('Location excluded');
 }
 if(Array.isArray(rules.states)&&rules.states.length){
  if(!ctx.state)missing('State required');
  else if(!rules.states.includes(ctx.state))fail('Region excluded');
 }
 if(rules.membership_required===true){
  if(ctx.membership===null)missing('Loyalty status required');
  else if(!ctx.membership)fail('Membership required');
 }
 if(Array.isArray(rules.required_items)&&rules.required_items.length){
  if(!ctx.items.length)missing('Cart items required');
  else if(!rules.required_items.every(x=>ctx.items.includes(x)))fail('Eligible product not present');
 }
 if(o.source_type==='user_added')missing('User-provided coupon not independently verified');
 const d=o.discount||{};
 const type=d.type||o.discount_type,amount=d.amount==null?o.discount_value:d.amount;
 let saving=null;
 if(ctx.subtotal_cents===null)missing('Reliable order subtotal required for price calculation');
 else if(type==='fixed'&&cents(amount)!==null)saving=Math.min(ctx.subtotal_cents,cents(amount));
 else if(type==='percent'&&Number.isFinite(Number(amount))&&Number(amount)>=0&&Number(amount)<=100)
  saving=Math.round(ctx.subtotal_cents*Number(amount)/100);
 else missing('Source-backed discount formula unavailable');
 if(saving!==null&&d.max_discount!=null&&cents(d.max_discount)!==null)saving=Math.min(saving,cents(d.max_discount));
 if(saving!==null&&saving===0)fail('No positive savings');
 if(!known(o))saving=null;
 const status=errors.length?'ineligible':unknown.length?'needs_verification':'matches_published_rules';
 return {...o,eligibility_status:status,rejected_reasons:errors,unknown_requirements:unknown,
  estimated_savings_cents:status==='matches_published_rules'?saving:null,
  estimated_final_subtotal_cents:status==='matches_published_rules'&&saving!==null?ctx.subtotal_cents-saving:null,
  verified_checkout:false};
}
function compatible(a,b){
 const ra=a.rules||{},rb=b.rules||{};
 if(ra.one_per_order!==false||rb.one_per_order!==false)return false;
 if(!Array.isArray(ra.stack_with)||!Array.isArray(rb.stack_with))return false;
 if(!ra.stack_with.includes(b.id)||!rb.stack_with.includes(a.id))return false;
 if(ra.stack_group&&rb.stack_group&&ra.stack_group===rb.stack_group)return false;
 if((a.discount?.type||a.discount_type)!=='fixed'||(b.discount?.type||b.discount_type)!=='fixed')return false;
 if(ra.excludes?.includes(b.id)||rb.excludes?.includes(a.id))return false;
 return true;
}
function rank(offers,raw={},now=new Date()){
 const ctx={store_id:String(raw.store_id||''),zip:/^\d{5}$/.test(raw.zip||'')?raw.zip:null,
  state:/^[A-Z]{2}$/.test(raw.state||'')?raw.state:null,
  channel:['online','in_store','pickup','delivery','drive_thru','mobile_order'].includes(raw.channel)?raw.channel:null,
  membership:typeof raw.membership==='boolean'?raw.membership:null,
  subtotal_cents:cents(raw.subtotal),items:Array.isArray(raw.items)?raw.items.slice(0,50).map(String):[]};
 const evaluated=(Array.isArray(offers)?offers:[]).slice(0,120).map(o=>validity(o,ctx,now));
 const order={matches_published_rules:0,needs_verification:1,ineligible:2};
 evaluated.sort((a,b)=>(order[a.eligibility_status]-order[b.eligibility_status])||
  (b.estimated_savings_cents||0)-(a.estimated_savings_cents||0)||
  a.title.localeCompare(b.title));
 const knownOffers=evaluated.filter(x=>x.eligibility_status==='matches_published_rules'&&
  x.estimated_savings_cents>0);
 const combos=knownOffers.map(x=>({ids:[x.id],titles:[x.title],estimated_savings_cents:x.estimated_savings_cents,
  estimated_final_subtotal_cents:ctx.subtotal_cents-x.estimated_savings_cents,
  status:'single_offer',checkout_verified:false}));
 const max=ctx.store_id==='wendys'?2:1;
 if(max>1)for(let i=0;i<knownOffers.length;i++)for(let j=i+1;j<knownOffers.length;j++){
  const a=knownOffers[i],b=knownOffers[j];
  if(compatible(a,b)&&[a.offer_type,b.offer_type].sort().join('|')==='loyalty_reward|retailer_offer'){
   const savings=Math.min(ctx.subtotal_cents,a.estimated_savings_cents+b.estimated_savings_cents);
   combos.push({ids:[a.id,b.id],titles:[a.title,b.title],estimated_savings_cents:savings,
    estimated_final_subtotal_cents:ctx.subtotal_cents-savings,
    status:'explicit_mutual_stacking',checkout_verified:false});
  }
 }
 combos.sort((a,b)=>b.estimated_savings_cents-a.estimated_savings_cents);
 return {checked_at:now.toISOString(),ranked_offers:evaluated,ranked_combinations:combos.slice(0,15),
  best_combination:combos[0]||null,checkout_verified:false,
  incompatible_or_unverified:evaluated.filter(x=>x.eligibility_status!=='matches_published_rules').map(x=>({
   id:x.id,title:x.title,status:x.eligibility_status,reasons:[...x.rejected_reasons,...x.unknown_requirements]})),
  explanation:combos.length?'Published-rule estimates require validation at merchant checkout.':
   'No complete, fresh, merchant-sourced offer rules support an exact estimate or stacking decision.'};
}
module.exports={cents,known,validity,compatible,rank};
