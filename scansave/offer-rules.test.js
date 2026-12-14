'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const rules=require('./offer-rules');
const now=new Date();
const yesterday=new Date(now.getTime()-86400000).toISOString();
const tomorrow=new Date(now.getTime()+86400000).toISOString();
const base={store_id:'wendys',title:'Fixture verified retailer offer',source_type:'authorized_merchant_api',
 rules_complete:true,source_checked_at:yesterday,expires_at:tomorrow,
 discount:{type:'fixed',amount:5},rules:{minimum_spend:20,channels:['pickup'],states:['WA'],zips:['98338'],
  membership_required:true,one_per_order:true,stack_with:[]},offer_type:'retailer_offer'};
const context={store_id:'wendys',subtotal:30,channel:'pickup',membership:true,zip:'98338',state:'WA'};
test('complete fresh merchant rules estimate exact savings without claiming checkout redemption',()=>{
 const out=rules.rank([{...base,id:'A'}],context,now);
 assert.equal(out.ranked_offers[0].eligibility_status,'matches_published_rules');
 assert.equal(out.best_combination.estimated_savings_cents,500);
 assert.equal(out.best_combination.estimated_final_subtotal_cents,2500);
 assert.equal(out.checkout_verified,false);
});
test('minimum spend, location, channel and membership are checked independently',()=>{
 const out=rules.rank([{...base,id:'A'}],
  {...context,subtotal:10,channel:'delivery',zip:'99999',membership:false},now);
 assert.equal(out.ranked_offers[0].eligibility_status,'ineligible');
 for(const word of ['Minimum','Channel','Location','Membership'])assert.ok(
  out.ranked_offers[0].rejected_reasons.some(x=>x.includes(word)),word);
});
test('expired offers are rejected',()=>{
 const out=rules.rank([{...base,id:'A',expires_at:new Date(now.getTime()-86400000).toISOString()}],context,now);
 assert.equal(out.ranked_offers[0].eligibility_status,'ineligible');
 assert.equal(out.best_combination,null);
});
test('user-added paper coupons are not treated as verified source discounts',()=>{
 const out=rules.rank([{...base,id:'A',source_type:'user_added'}],context,now);
 assert.equal(out.ranked_offers[0].eligibility_status,'needs_verification');
 assert.equal(out.best_combination,null);
});
test('unknown cart subtotal does not create estimates',()=>{
 const out=rules.rank([{...base,id:'A'}],{...context,subtotal:null},now);
 assert.equal(out.best_combination,null);
 assert.equal(out.ranked_offers[0].estimated_savings_cents,null);
});
test('single merchant deal and loyalty reward stack only with explicit mutual permissions',()=>{
 const a={...base,id:'A',title:'Offer',rules:{...base.rules,one_per_order:false,stack_group:'deal',stack_with:['B']}};
 const b={...base,id:'B',title:'Reward',discount:{type:'fixed',amount:3},offer_type:'loyalty_reward',
  rules:{...base.rules,one_per_order:false,stack_group:'reward',stack_with:['A']}};
 const valid=rules.rank([a,b],context,now);
 assert.equal(valid.best_combination.ids.length,2);
 assert.equal(valid.best_combination.estimated_savings_cents,800);
 const noMutual=rules.rank([a,{...b,rules:{...b.rules,stack_with:[]}}],context,now);
 assert.equal(noMutual.best_combination.ids.length,1);
 const differentMerchant=rules.rank([{...a,store_id:'mcdonalds'},{...b,store_id:'mcdonalds'}],
  {...context,store_id:'mcdonalds'},now);
 assert.equal(differentMerchant.best_combination.ids.length,1);
});
test('percentage discounts are not blindly combined with fixed or bundled reductions',()=>{
 const a={...base,id:'A',discount:{type:'percent',amount:20},
  rules:{...base.rules,one_per_order:false,stack_with:['B']}};
 const b={...base,id:'B',discount:{type:'fixed',amount:3},offer_type:'loyalty_reward',
  rules:{...base.rules,one_per_order:false,stack_with:['A']}};
 const out=rules.rank([a,b],context,now);
 assert.equal(out.best_combination.ids.length,1);
});
test('stale source verification cannot be treated as currently usable',()=>{
 const out=rules.rank([{...base,id:'A',source_checked_at:'2025-01-01T00:00:00.000Z'}],context,now);
 assert.equal(out.ranked_offers[0].eligibility_status,'needs_verification');
 assert.equal(out.best_combination,null);
});
