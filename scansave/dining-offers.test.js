'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const e=require('./dining-offers');
const TODAY='2026-12-13T17:30:00.000Z';
const context=(changes={})=>({
 restaurant_id:'wendys',zip:'98338',store_id:'98338',channel:'pickup',
 membership:true,local_datetime:'2026-12-13T09:30',subtotal:30,
 items:[{id:'combo',name:'Combo meal',quantity:1,unit_price:30}],...changes
});
function offer(id,kind,changes={}){
 return {id,title:'Test '+id,chain_id:'wendys',source:'official_public',verified_at:TODAY,
  verification:'advertised_publicly',rules_complete:true,kind,
  rules:{minimum_spend:15,channels:['pickup','mobile_order'],locations:['98338'],requires_membership:true,
   valid_from:'2026-12-01',valid_until:'2026-12-31',
   stack_group:kind,stack_with:[],one_per_order:true,...changes.rules},
  discount:{type:'fixed',amount:5,...changes.discount},
  ...Object.fromEntries(Object.entries(changes).filter(([k])=>k!=='discount'&&k!=='rules'))};
}
test('UPC/EAN check digits are validated, not treated as offer codes',()=>{
 assert.equal(e.gtinCheck('049000050103'),true);
 assert.equal(e.gtinCheck('049000050104'),false);
 assert.equal(e.inspectBarcode('049000050103','upc_a').context_type,'item_gtin_unmapped');
 assert.equal(e.inspectBarcode('REC123456','code_128').context_type,'opaque_merchant_payload');
 assert.equal(e.inspectBarcode('not-a-qr','qr_code').status,'unsupported');
});
test('never invent restaurant, order or offer identity for Code 128',()=>{
 const result=e.matchAndRank([],context({barcode:'CONFIDENTIAL-ORDER-123',barcode_format:'code_128'}),new Date(TODAY));
 assert.equal(result.order_context.barcode.is_identified,false);
 assert.equal(result.order_context.barcode.context_type,'opaque_merchant_payload');
 assert.equal(JSON.stringify(result).includes('CONFIDENTIAL-ORDER-123'),false);
});
test('complete sourced fixed discount matches all supplied order requirements',()=>{
 const r=e.matchAndRank([offer('A','retailer_offer')],context(),new Date(TODAY));
 assert.equal(r.ranked_offers[0].eligibility,'matches_published_rules');
 assert.equal(r.ranked_offers[0].expected_savings_cents,500);
 assert.equal(r.best_combination.estimated_savings_cents,500);
 assert.equal(r.best_combination.final_estimated_subtotal_cents,2500);
 assert.equal(r.definitely_redeemable_count,0);
});
test('ineligible minimum/location/membership/channel/time are flagged individually',()=>{
 const r=e.matchAndRank([offer('B','retailer_offer')],context({
  subtotal:10,zip:'99999',store_id:'99999',membership:false,
  channel:'delivery',local_datetime:'2027-01-01T10:00'
 }),new Date(TODAY));
 const o=r.ranked_offers[0];
 assert.equal(o.eligibility,'ineligible');
 for(const words of ['Minimum','location','Membership','channel','expired'])assert.ok(o.failure_reasons.some(s=>s.toLowerCase().includes(words.toLowerCase())),words);
 assert.equal(r.best_combination,null);
});
test('unknown public coupon cannot create expected savings even if title advertises dollar figure',()=>{
 const r=e.matchAndRank([{
  id:'T',title:'20% discount!',chain_id:'wendys',source:'public_merchant_feed',
  code:'SAVE20',valid_until:'2026-12-31',verification:'not_verified_for_menu_item'
 }],context(),new Date(TODAY));
 assert.equal(r.ranked_offers[0].eligibility,'needs_verification');
 assert.equal(r.ranked_offers[0].expected_savings_cents,null);
 assert.equal(r.best_combination,null);
});
test('code is presented only as sourced and never as auto-applied without retailer API',()=>{
 const o=offer('C','retailer_offer',{code:'ABC20',automatic_discount:true,code_is_restaurant_issued:true});
 const r=e.matchAndRank([o],context(),new Date(TODAY)).ranked_offers[0];
 assert.equal(r.code,'ABC20');
 assert.equal(r.automatic_discount,false);
 assert.equal(r.checkout_confirmed,false);
});
test('restaurant-issued barcode can be recognized only from an exact source record',()=>{
 const o=offer('D','retailer_offer',{source:'authorized_restaurant_api',barcode_presentation:{format:'code_128',value:'DYNAMIC123',issued_by_restaurant:true}});
 const r=e.matchAndRank([o],context({barcode:'DYNAMIC123',barcode_format:'code_128'}),new Date(TODAY));
 assert.equal(r.order_context.barcode.is_identified,true);
 assert.equal(r.order_context.barcode.offer_id,'D');
 const other=e.matchAndRank([o],context({barcode:'OTHER123',barcode_format:'code_128'}),new Date(TODAY));
 assert.equal(other.order_context.barcode.is_identified,false);
});
test('McDonald’s single-deal rule blocks stacking without inventing availability',()=>{
 const o1=offer('A','retailer_offer',{chain_id:'mcdonalds',rules:{stack_with:['B'],one_per_order:false}});
 const o2=offer('B','loyalty_reward',{chain_id:'mcdonalds',rules:{stack_with:['A'],one_per_order:false}});
 const r=e.matchAndRank([o1,o2],context({restaurant_id:'mcdonalds'}),new Date(TODAY));
 assert.equal(r.ranked_combinations.length,2);
 assert.equal(r.best_combination.offer_ids.length,1);
});
test('Wendy’s reward and offer can stack only if explicitly mutually authorized',()=>{
 const a=offer('A','retailer_offer',{rules:{stack_with:['B'],one_per_order:false}});
 const b=offer('B','loyalty_reward',{rules:{stack_with:['A'],one_per_order:false},discount:{amount:3}});
 const r=e.matchAndRank([a,b],context(),new Date(TODAY));
 assert.equal(r.best_combination.offer_ids.length,2);
 assert.equal(r.best_combination.estimated_savings_cents,800);
 const strict=e.matchAndRank([a,offer('B','loyalty_reward',{discount:{amount:3}})],context(),new Date(TODAY));
 assert.equal(strict.best_combination.offer_ids.length,1);
});
test('percentage discount and cap use whole-cent math',()=>{
 const r=e.matchAndRank([offer('percent','retailer_offer',{discount:{type:'percent',amount:20,percent_cap:4.50}})],context(),new Date(TODAY));
 assert.equal(r.best_combination.estimated_savings_cents,450);
});
test('unknown location and membership never become passed conditions',()=>{
 const r=e.matchAndRank([offer('A','retailer_offer')],context({zip:'',store_id:'',membership:null}),new Date(TODAY));
 assert.equal(r.ranked_offers[0].eligibility,'needs_verification');
 assert.equal(r.best_combination,null);
});

test('unverified public offers cannot spoof a presentable restaurant barcode',()=>{
 const publicOffer={id:'z',title:'Deal with barcode',source:'public_merchant_feed',chain_id:'wendys',
  rules_complete:true,verified_at:TODAY,
  barcode_presentation:{format:'code_128',value:'UNAUTH-CODE',issued_by_restaurant:true}};
 const r=e.matchAndRank([publicOffer],context({barcode:'UNAUTH-CODE',barcode_format:'code_128'}),new Date(TODAY));
 assert.equal(r.ranked_offers[0].barcode_presentation,null);
 assert.equal(r.order_context.barcode.is_identified,false);
});
test('item-scoped percent discounts do not discount unrelated cart lines',()=>{
 const scoped=offer('scope','retailer_offer',{rules:{item_ids:['combo']},discount:{type:'percent',amount:20}});
 const ctx=context({subtotal:50,items:[{id:'combo',name:'Combo',unit_price:20,quantity:1},{id:'fries',name:'Fries',unit_price:30,quantity:1}]});
 const r=e.matchAndRank([scoped],ctx,new Date(TODAY));
 assert.equal(r.best_combination.estimated_savings_cents,400);
 assert.equal(r.best_combination.final_estimated_subtotal_cents,4600);
});
test('bundle saving uses only item-scoped prices and requires priced items',()=>{
 const scoped=offer('bundle','meal_bundle',{rules:{item_ids:['combo']},discount:{type:'bundle_fixed',bundle_price:15}});
 const c=context({subtotal:50,items:[{id:'combo',name:'Combo',unit_price:20,quantity:1},{id:'fries',name:'Fries',unit_price:30,quantity:1}]});
 const r=e.matchAndRank([scoped],c,new Date(TODAY));
 assert.equal(r.best_combination.estimated_savings_cents,500);
});
test('stale source date makes apparent deal unverified',()=>{
 const o=offer('stale','retailer_offer',{verified_at:'2026-10-01T00:00:00.000Z'});
 const r=e.matchAndRank([o],context(),new Date(TODAY));
 assert.equal(r.ranked_offers[0].eligibility,'needs_verification');
 assert.equal(r.best_combination,null);
});
test('absolute expiration hour is checked when source provides a full timestamp',()=>{
 const o=offer('time','retailer_offer',{rules:{valid_until:'2026-12-13T09:00:00-08:00'}});
 const expired=context({order_at_iso:'2026-12-13T17:45:00.000Z',local_datetime:'2026-12-13T09:45'});
 const r=e.matchAndRank([o],expired,new Date(TODAY));
 assert.equal(r.ranked_offers[0].eligibility,'ineligible');
 assert.ok(r.ranked_offers[0].failure_reasons.some(x=>x.includes('expired')));
});

test('valid UPC/EAN can match a user-entered item GTIN without guessing the restaurant',()=>{
 const r=e.matchAndRank([],context({
  barcode:'049000050103',barcode_format:'upc_a',
  items:[{id:'bottle',name:'Bottled soft drink',gtin:'049000050103',quantity:1,unit_price:3}],
  subtotal:3
 }),new Date(TODAY));
 assert.equal(r.order_context.barcode.context_type,'matched_user_entered_item');
 assert.equal(r.order_context.barcode.is_identified,true);
 assert.equal(r.order_context.barcode.item_id,'bottle');
 assert.equal(r.definitely_redeemable_count,0);
});

test('order subtotal conflicts cannot produce a deceptively precise final total',()=>{
 const deal=offer('A','retailer_offer');
 const r=e.matchAndRank([deal],context({subtotal:40,
  items:[{id:'combo',name:'Combo',unit_price:30,quantity:1}]}),new Date(TODAY));
 assert.equal(r.order_context.subtotal_consistent,false);
 assert.equal(r.ranked_offers[0].eligibility,'needs_verification');
 assert.equal(r.best_combination,null);
});
