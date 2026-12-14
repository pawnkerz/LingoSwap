'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const dining=require('./dining');

test('launch catalog includes 22 real chain entries with restricted official URLs',()=>{
 assert.equal(dining.CHAINS.length,22);
 assert.equal(new Set(dining.CHAINS.map(c=>c.id)).size,22);
 for(const c of dining.CHAINS) {
  assert.ok(c.deals_url.startsWith('https://'));
  assert.equal(dining.allowedOfficialLink(c.deals_url,c),true,c.name);
 }
});
test('search by chain, category, name without inventing custom chains',()=>{
 assert.equal(dining.chainFor("McDonald's").id,'mcdonalds');
 assert.ok(dining.allChains('pizza').some(c=>c.id==='dominos'));
 assert.equal(dining.chainFor('Invented Restaurant 2026'),null);
 assert.ok(dining.allChains('', 'Pizza').every(c=>c.category==='Pizza'));
});
test('ZIP input is optional and only five-digit codes accepted',()=>{
 assert.equal(dining.validZip('98338'),'98338');
 assert.equal(dining.validZip('98338; DROP TABLE'), '');
 assert.equal(dining.validZip(''), '');
});
test('QR codes never automatically authorize arbitrary URL navigation',()=>{
 const m=dining.chainFor('mcdonalds');
 assert.equal(dining.validateRestaurantQR('https://mcdonalds.com/us/en-us/deals.html',m).trusted,true);
 assert.equal(dining.validateRestaurantQR('https://mcdonalds.com.evil.test/coupon',m).trusted,false);
 assert.equal(dining.validateRestaurantQR('javascript:alert(1)',m).trusted,false);
 assert.equal(dining.validateRestaurantQR('https://tacobell.com/offers',m).trusted,false);
 assert.equal(dining.validateRestaurantQR('82912281727383999',m).url,null);
});
test('official HTML snippet only yields a conditional advertised offer, not verified personal eligibility',()=>{
 const chain=dining.chainFor('mcdonalds');
 const html='<h3>Enjoy a $5 McChicken Meal Deal</h3><p>at participating restaurants</p>';
 const result=dining.extractOfficialPromotions(html,chain,'2026-12-13T18:00:00.000Z');
 assert.equal(result.length,1);
 assert.equal(result[0].title,'$5 McChicken Meal Deal');
 assert.equal(result[0].verification,'advertised_publicly');
 assert.equal(result[0].usable_right_now,'requires_retailer_confirmation');
 assert.equal(result[0].savings_amount,null);
 assert.equal(dining.extractOfficialPromotions('<p>What deals do you have?</p>',chain).length,0);
});
test('public coupons are never marked verified and expired promotions are removed',()=>{
 const chain=dining.chainFor('wendys');
 const soon=new Date(Date.now()+5*86400000).toISOString();
 const past=new Date(Date.now()-5*86400000).toISOString();
 const feed={results:[
  {title:"Wendy's mobile rewards",id:'first',merchant:{name:"Wendy's"},url:'/deal/first',valid_until:soon,code:'EXAMPLE'},
  {title:"Wendy's expired rewards",id:'second',merchant:{name:"Wendy's"},url:'/deal/expired',valid_until:past},
  {title:'McDonald’s meal',id:'third',merchant:{name:"McDonald's"},url:'/deal/third'}
 ]};
 const out=dining.normalizePublicDeals(feed,chain,'');
 assert.equal(out.status,'ok');
 assert.equal(out.offers.length,1);
 assert.equal(out.offers[0].verification,'not_verified_for_menu_item');
 assert.equal(out.offers[0].savings_amount,null);
});
test('official and external shopping links are labeled distinctly',()=>{
 const chain=dining.chainFor('dominos');
 const links=dining.searchLinks(chain,'pepperoni', '98445');
 assert.equal(links[0].source_kind,'official');
 assert.equal(links[2].source_kind,'external_search');
 assert.ok(links.some(l=>l.url.includes('98445')));
 assert.ok(links.every(l=>l.url.startsWith('https://')));
});
test('restaurant personal savings are not inferred by discovery',async()=>{
 const result=await dining.discover({chainId:'unknown-restaurant',menu:'burger'});
 assert.equal(result.status,'chain_not_found');
 assert.equal(result.verified_usable_count,0);
});
