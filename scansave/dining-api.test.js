'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {server}=require('./server');

test('public health route works; private restaurant matching denies unsigned requests',async t=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const health=await fetch(base+'/health');
 assert.equal(health.status,200);
 const info=await health.json();
 assert.equal(info.dining_evaluation_version,'1.0');
 assert.ok(info.dining_supported_linear_barcodes.includes('Code 128'));
 const body={restaurant_id:'wendys',barcode:'PRIVATE-RECEIPT-SECRET',barcode_format:'code_128',
  zip:'98338',channel:'pickup',membership:true,subtotal:20};
 const r=await fetch(base+'/api/dining/evaluate',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
 });
 assert.ok([401,503].includes(r.status),'Anonymous private route must not return 200');
 const response=await r.json();
 assert.ok(['SIGN_IN_REQUIRED','ACCOUNT_SERVICE_UNAVAILABLE'].includes(response.error));
 assert.equal(JSON.stringify(response).includes('PRIVATE-RECEIPT-SECRET'),false);
});
