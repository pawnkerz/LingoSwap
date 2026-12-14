'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {server,dining}=require('./server');

test('POST Food matching evaluates order rules and never echoes private receipt barcode',async t=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const health=await fetch(base+'/health');
 assert.equal(health.status,200);
 const info=await health.json();
 assert.equal(info.dining_evaluation_version,'1.0');
 assert.ok(info.dining_supported_linear_barcodes.includes('Code 128'));

 const initial=dining.discover;
 const stamp=new Date().toISOString();
 const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
 dining.discover=async()=>({
  status:'ok',chain:dining.chainFor('wendys'),checked_at:stamp,
  official_check_status:'checked',public_feed_status:'ok',
  links:[{label:'Official Wendy’s offers',url:'https://www.wendys.com/offers-coupons',source_kind:'official'}],
  offers:[{
   id:'test-wendys-4',title:'FIXTURE - $4 off',source:'official_public',
   chain_id:'wendys',verified_at:stamp,verification:'advertised_publicly',
   rules_complete:true,kind:'retailer_offer',
   rules:{minimum_spend:15,channels:['pickup'],locations:['98338'],
    requires_membership:true,valid_until:tomorrow},
   discount:{type:'fixed',amount:4}
  }]
 });
 t.after(()=>{dining.discover=initial});
 const body={restaurant_id:'wendys',barcode:'PRIVATE-ORDER-REF-SECRET',barcode_format:'code_128',
  zip:'98338',channel:'pickup',membership:true,subtotal:20,
  items:[{id:'burger',name:'Burger',quantity:1,unit_price:20}],
  local_datetime:new Date().toISOString().slice(0,16),
  order_at_iso:new Date().toISOString()};
 const res=await fetch(base+'/api/dining/evaluate',{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify(body)
 });
 assert.equal(res.status,200);
 const result=await res.json();
 assert.equal(result.status,'ok');
 assert.equal(result.eligibility.ranked_offers.length,1);
 assert.equal(result.eligibility.ranked_offers[0].eligibility,'matches_published_rules');
 assert.equal(result.eligibility.best_combination.estimated_savings_cents,400);
 assert.equal(result.eligibility.best_combination.final_estimated_subtotal_cents,1600);
 assert.equal(result.eligibility.checkout_verified,false);
 assert.equal(result.eligibility.order_context.barcode.is_identified,false);
 assert.equal(JSON.stringify(result).includes('PRIVATE-ORDER-REF-SECRET'),false);
 assert.equal(JSON.stringify(result).includes('FIXTURE - $4 off'),true);

 const bad=await fetch(base+'/api/dining/evaluate',{method:'POST',
  headers:{'Content-Type':'application/json'},body:'{oops'});
 assert.equal(bad.status,400);

 const invalid=await fetch(base+'/api/dining/evaluate',{method:'POST',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({restaurant_id:'unknown'})});
 assert.equal(invalid.status,400);
});
