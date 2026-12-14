'use strict';
/*
 ScanSave Food & Dining discovery v1.
 This module DOES NOT access private restaurant accounts, generate loyalty QR codes,
 assert coupon redemption, or scrape blocked websites. An official landing page is
 not proof an offer can be redeemed at every location or in every account.
*/
const CHAINS=require('./dining-chains.json');
const {robotsAllowed}=require('./compare');
const LOOKUP=new Map(CHAINS.map(x=>[x.id,x]));
const DAY=86400000;
const memory=new Map();
const ROBOTS=new Map();
const PROMO_HOST='partners.clickwise.net';
const RULES={
 mcdonalds:[
  {title:'$5 McChicken Meal Deal',pattern:/\$5(?:\.00)?\s*McChicken.{0,14}Meal\s*Deal/i,kind:'meal_bundle'},
  {title:'$6 McDouble Meal Deal',pattern:/\$6(?:\.00)?\s*McDouble.{0,14}Meal\s*Deal/i,kind:'meal_bundle'}
 ],
 wendys:[
  {title:'Biggie Deals value menu',pattern:/\$4.{0,30}\$6.{0,30}\$8.{0,35}Biggie\s*Deals/i,kind:'meal_bundle'}
 ]
};
function text(v,max=150){return String(v==null?'':v).trim().slice(0,max)}
function normalize(s){return String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'')}
function allChains(query='',category='all'){
 const q=text(query,100).toLowerCase(),cat=text(category,45).toLowerCase();
 return CHAINS.filter(c=>(cat==='all'||!cat||c.category.toLowerCase()===cat)&&(!q||c.name.toLowerCase().includes(q)||c.category.toLowerCase().includes(q)||c.id.includes(normalize(q))));
}
function chainFor(input){
 const q=normalize(text(input,100));
 if(!q)return null;
 return LOOKUP.get(q)||CHAINS.find(c=>normalize(c.name)===q)||null;
}
function validZip(value){
 const v=String(value||'').trim();
 return /^\d{5}$/.test(v)?v:'';
}
function safeHttp(value){
 try{
  const u=new URL(value);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u:null;
 }catch{return null}
}
function allowedOfficialLink(url,chain){
 const u=safeHttp(url);
 return !!(u&&(u.hostname===chain.domain||u.hostname.endsWith('.'+chain.domain)));
}
function validateRestaurantQR(raw,chain){
 const value=text(raw,1200);
 const url=safeHttp(value);
 if(!url)return {kind:'text',trusted:false,summary:value.slice(0,160),url:null};
 const trusted=chain?allowedOfficialLink(url.href,chain):CHAINS.some(c=>allowedOfficialLink(url.href,c));
 return {
  kind:'url',trusted,summary:trusted?'Recognized official restaurant domain':'Unverified external URL. Do not enter payment or login details based on this scan.',
  url:trusted?url.href:null,domain:text(url.hostname,100)
 };
}
async function requestText(url,accept='text/html',timeout=5800,maxBytes=480000){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeout);
 try{
  const r=await fetch(url,{redirect:'error',signal:controller.signal,
   headers:{'User-Agent':'ScanSaveBeta/0.6 (public dining discovery; https://scansave-beta.onrender.com)','Accept':accept}});
  if(!r.ok)return {ok:false,status:r.status,body:''};
  if(!String(r.headers.get('content-type')||'').toLowerCase().includes(accept))return {ok:false,status:415,body:''};
  const len=Number(r.headers.get('content-length'))||0;if(len>maxBytes)return {ok:false,status:413,body:''};
  const result=await r.text();if(result.length>maxBytes)return {ok:false,status:413,body:''};
  return {ok:true,status:r.status,body:result};
 }catch{return {ok:false,status:503,body:''}}
 finally{clearTimeout(timer)}
}
async function canRead(url){
 const u=safeHttp(url);if(!u)return false;
 const key=u.origin;
 const existing=ROBOTS.get(key);
 if(existing&&existing.exp>Date.now())return existing.read(u.pathname);
 const r=await requestText(key+'/robots.txt','text/plain',3500,150000);
 let fn;
 if(r.ok)fn=path=>robotsAllowed(r.body,path,'ScanSaveBeta');
 else if(r.status===404||r.status===410)fn=()=>true;
 else fn=()=>false;
 ROBOTS.set(key,{read:fn,exp:Date.now()+6*3600000});
 if(ROBOTS.size>80)ROBOTS.delete(ROBOTS.keys().next().value);
 return fn(u.pathname);
}
function stripMarkup(input){
 return String(input||'').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,' ')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,' ')
  .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi,' ')
  .replace(/<!--[\s\S]*?-->/g,' ').replace(/<[^>]+>/g,' ')
  .replace(/&(?:nbsp|thinsp);/gi,' ').replace(/&(?:reg|trade);/gi,'')
  .replace(/&amp;/gi,'&').replace(/&dollar;/gi,'$')
  .replace(/\s+/g,' ').trim().slice(0,280000);
}
function extractOfficialPromotions(body,chain,checkedAt=new Date().toISOString()){
 const plain=stripMarkup(body),patterns=RULES[chain.id]||[];
 if(!plain)return [];
 return patterns.filter(rule=>rule.pattern.test(plain)).map(rule=>({
  id:'official-'+chain.id+'-'+normalize(rule.title),chain_id:chain.id,
  title:rule.title,kind:rule.kind,source:'official_chain_page',source_url:chain.deals_url,
  checked_at:checkedAt,verification:'advertised_publicly',
  usable_right_now:'requires_retailer_confirmation',
  code:null,savings_amount:null,
  conditions:'Offer was found on an official public page, but branch participation, account eligibility, time and checkout availability must be confirmed.',
  redemption:'Open the official deals page or restaurant app; select a participating location and review the displayed conditions.'
 }));
}
async function officialPromotions(chain){
 const url=chain.deals_url,key='official:'+chain.id;
 const hit=memory.get(key);if(hit&&hit.expires>Date.now())return hit.data;
 let result;
 if(!allowedOfficialLink(url,chain)&&!(chain.id==='burgerking'&&url.startsWith('https://campaign.bk.com/'))
 &&!(chain.id==='popeyes'&&url.startsWith('https://campaign.popeyes.com/'))){
  result={status:'unavailable',checked_at:new Date().toISOString(),offers:[]};
 }else if(!(await canRead(url))){
  result={status:'not_permitted_or_unavailable',checked_at:new Date().toISOString(),offers:[]};
 }else{
  const response=await requestText(url);
  result={status:response.ok?'checked':'unavailable',checked_at:new Date().toISOString(),
   offers:response.ok?extractOfficialPromotions(response.body,chain):[]};
 }
 memory.set(key,{data:result,expires:Date.now()+(result.status==='checked'?30:10)*60000});
 if(memory.size>120)memory.delete(memory.keys().next().value);
 return result;
}
function merchantOfDeal(item){
 const raw=normalize(item?.merchant?.name||item?.merchant_name||item?.program?.name||item?.program_name||'');
 return CHAINS.find(c=>normalize(c.name)===raw||c.id===raw)||null;
}
function normalizePublicDeals(raw,chain,menu){
 if(!raw||!Array.isArray(raw.results))return {status:'unavailable',offers:[]};
 const now=Date.now(),itemQuery=text(menu,110).toLowerCase();
 const output=[];
 for(const deal of raw.results.slice(0,100)){
  if(!deal||typeof deal.title!=='string'||merchantOfDeal(deal)?.id!==chain.id)continue;
  if(itemQuery){
   const keywords=itemQuery.split(/[^a-z0-9]+/).filter(w=>w.length>=4);
   if(keywords.length&&!keywords.some(w=>deal.title.toLowerCase().includes(w)))continue;
  }
  const expiry=Date.parse(deal.valid_until||'');
  if(Number.isFinite(expiry)&&expiry<now)continue;
  let u;try{u=new URL(deal.url||'', 'https://'+PROMO_HOST)}catch{continue}
  if(u.protocol!=='https:'||u.hostname!==PROMO_HOST)continue;
  output.push({id:text(deal.id,70),chain_id:chain.id,title:text(deal.title,145),
   code:text(deal.code,65)||null,kind:'public_promo_candidate',source:'public_merchant_feed',
   source_url:u.href,valid_until:Number.isFinite(expiry)?new Date(expiry).toISOString():null,
   verification:'not_verified_for_menu_item',
   usable_right_now:'requires_retailer_confirmation',savings_amount:null,
   conditions:'Publicly listed promotion. Restaurant, item, account, location, and redemption eligibility have not been confirmed.'});
  if(output.length>=8)break;
 }
 return {status:'ok',offers:output};
}
async function publicPromotions(chain,menu){
 const key='public-dining-feed';
 let hit=memory.get(key);
 if(!hit||hit.expires<Date.now()){
  let result;
  try{
   const r=await requestText('https://'+PROMO_HOST+'/api/v1/deals/?lang=en&page_size=50','application/json',6000,1000000);
   result=r.ok?JSON.parse(r.body):null;
  }catch{result=null}
  hit={data:result,expires:Date.now()+10*60000};
  memory.set(key,hit);
 }
 return normalizePublicDeals(hit.data,chain,menu);
}
function searchLinks(chain,menu,zip){
 const q=text(menu,75),loc=validZip(zip),where=loc?' '+loc:'';
 const site='site:'+chain.domain+' ';
 return [
  {label:(new URL(chain.deals_url).pathname==='/'?'Official restaurant site — check deals':'Official deals & promotions'),source_kind:'official',url:chain.deals_url},
  {label:'Rewards and app-only offers',source_kind:'official',url:chain.rewards_url},
  {label:'Search official site for menu item',source_kind:'external_search',url:'https://www.google.com/search?q='+encodeURIComponent(site+(q||chain.name)+' offers deals coupons')},
  {label:'Compare restaurant coupon & promo-code listings',source_kind:'external_search',url:'https://www.google.com/search?q='+encodeURIComponent(chain.name+' '+q+' current coupon promo code')},
  {label:'Check bundles and combo meals',source_kind:'external_search',url:'https://www.google.com/search?q='+encodeURIComponent(chain.name+' '+q+' combo meal bundle value menu')},
  {label:loc?'Find promotions near '+loc:'Find local offers near you',source_kind:'external_search',url:'https://www.google.com/search?q='+encodeURIComponent(chain.name+where+' local deals coupons nearby')},
  {label:'See delivery and pickup promotions',source_kind:'external_search',url:'https://www.google.com/search?q='+encodeURIComponent(chain.name+' '+q+' pickup delivery promotion')}
 ];
}
async function discover({chainId,menu='',zip='',scan=''}) {
 const chain=chainFor(chainId);if(!chain)return {status:'chain_not_found',offers:[],links:[],verified_usable_count:0};
 const [official,publicDeals]=await Promise.all([officialPromotions(chain),publicPromotions(chain,menu)]);
 const offers=[...official.offers,...publicDeals.offers];
 return {
  status:'ok',chain,query:text(menu,100),zip:validZip(zip),
  checked_at:new Date().toISOString(),
  official_check_status:official.status,public_feed_status:publicDeals.status,
  scan:scan?validateRestaurantQR(scan,chain):null,
  offers,links:searchLinks(chain,menu,zip),
  verified_usable_count:0,
  interpretation:'No offer has been confirmed redeemable for your specific account, menu item, restaurant location and checkout. Official advertised offers and public leads require verification.',
  warnings:[
   'Official rewards and app-only offers may require an account and may be personalized.',
   'Restaurant prices and availability vary by store and ordering channel.',
   'Do not scan or redeem a coupon code generated by ScanSave; use the restaurant-issued code.',
   'Entering a ZIP code narrows the external local-search shortcuts, not automatic location verification.'
  ]
 };
}
module.exports={CHAINS,allChains,chainFor,validZip,validateRestaurantQR,stripMarkup,
 extractOfficialPromotions,normalizePublicDeals,searchLinks,discover,allowedOfficialLink};
