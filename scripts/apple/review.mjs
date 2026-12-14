import { createHash, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const keyId = required('APP_STORE_CONNECT_KEY_ID');
const key = required('APP_STORE_CONNECT_KEY_P8');
const issuer = process.env.APP_STORE_CONNECT_ISSUER_ID;
function token() {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const claims = { aud: 'appstoreconnect-v1', iat: now, exp: now + 300, ...(issuer ? { iss: issuer } : { sub: 'user' }) };
  const body = `${encode({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${encode(claims)}`;
  return `${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
import assert from 'node:assert/strict';
async function api(path, method='GET', data) {
  const response = await fetch('https://api.appstoreconnect.apple.com'+path, {
    method, headers:{Authorization:'Bearer '+token(),'Content-Type':'application/json'},
    body:data?JSON.stringify({data}):undefined,signal:AbortSignal.timeout(30000)
  });
  const result=await response.json();
  if(!response.ok) {
    console.log(method,path,response.status,result.errors?.map(e=>[e.code,e.title,e.detail?.replace(/https?:\S+/g,'URL').slice(0,300)]));
    throw new Error('App Store Connect request failed');
  }
  return result;
}
const app='/v1/apps/6835715711';
assert.equal((await api(app)).data.attributes.bundleId,'live.cohub.ios');
const refs={IOS:'0ff514a0-5179-4de4-9a66-5ce07632894c',MAC_OS:'c29827db-0353-4d8f-bb84-fed9d73dd5cd'};
const versions=await api(app+'/appStoreVersions?include=build');
const reviews=await api(app+'/reviewSubmissions?include=appStoreVersionForReview');
const states={};
for (const [platform,id] of Object.entries(refs)) {
  const review=reviews.data.find(r=>r.id===id && r.attributes.platform===platform);
  assert(review);
  const items=(await api('/v1/reviewSubmissions/'+id+'/items?include=appStoreVersion,subscriptionVersion,inAppPurchaseVersion,subscriptionGroupVersion')).data;
  const item=items.find(i=>i.relationships.appStoreVersion?.data);
  const version=versions.data.find(v=>v.id===item?.relationships.appStoreVersion.data.id);
  const build=versions.included.find(b=>b.id===version?.relationships.build.data?.id);
  console.log(platform,review.attributes.state,version?.attributes.versionString,version?.attributes.releaseType,version?.attributes.appStoreState,build?.attributes.version,build?.attributes.processingState);
  for(const i of items) console.log('ITEM',platform,i.attributes.state,...Object.values(i.relationships).filter(r=>r.data).map(r=>r.data.type+' '+r.data.id));
  assert.equal(version.attributes.platform,platform);
  assert.equal(version.attributes.releaseType,'MANUAL');
  assert.equal(version.attributes.versionString,'1.0.0');
  assert.equal(build.attributes.version,'78.1');
  assert.equal(build.attributes.processingState,'VALID');
  states[platform]={review,item,items};
}
const ids=['6846996033','6846996236','6846995699','6846996055','6846995383','6846995225','6846995111','6846995585','6846995766','22703421'];
const products=[];
for(const [i,id] of ids.entries()){
  const group=i===9, sub=i<5;
  const path=(group?'/v1/subscriptionGroups/':sub?'/v1/subscriptions/':'/v2/inAppPurchases/')+id;
  const {data,included=[]}=await api(path+'?include=versions'+(group?'':',appStoreReviewScreenshot'));
  if(!group) assert(data.attributes.productId.startsWith('live.cohub.ios.'));
  const screenshot=included.find(x=>x.type.endsWith('Screenshots'));
  const editions=included.filter(x=>x.type.endsWith('Versions'));
  console.log('PRODUCT',id,data.attributes.productId??'group',data.attributes.state,screenshot?.attributes.assetDeliveryState?.state??'-',...editions.map(v=>v.id+' '+v.attributes.state));
  products.push({id,group,sub,path,screenshot,editions});
}

const relate=(type,id)=>({data:{type,id}});
async function upload({sub,id,screenshot}) {
  const fileName=sub?'plans.png':'packs.png';
  const bytes=await readFile('screens/'+fileName);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),sub?'2c7dca5513c5dc6dc447c2f598f517d944ba94bea3dbd0a8c73a6fc1572388e4':'232a358ec154c4d2597b45462d3985b15bdf27359eca74fb7f54e3823ad2c484');
  const sourceFileChecksum=createHash('md5').update(bytes).digest('hex');
  const type=(sub?'subscription':'inAppPurchase')+'AppStoreReviewScreenshots';
  const path='/v1/'+type;
  const relationships=sub?{subscription:relate('subscriptions',id)}:{inAppPurchaseV2:relate('inAppPurchases',id)};
  const asset=screenshot??(await api(path,'POST',{type,attributes:{fileName,fileSize:bytes.length},relationships})).data;
  const url=path+'/'+asset.id;
  let info=asset.attributes;
  assert.equal(info.fileName,fileName);
  assert.equal(info.fileSize,bytes.length);
  if (info.assetDeliveryState.state==='AWAITING_UPLOAD') {
    for (const op of info.uploadOperations) {
      const result=await fetch(op.url,{method:op.method,headers:Object.fromEntries(op.requestHeaders.map(h=>[h.name,h.value])),body:bytes.subarray(op.offset,op.offset+op.length),signal:AbortSignal.timeout(30000)});
      if (!result.ok) throw new Error('Upload failed '+result.status);
    }
    info=(await api(url,'PATCH',{type,id:asset.id,attributes:{uploaded:true,sourceFileChecksum}})).data.attributes;
  }
  for(let i=0;i<25 && info.assetDeliveryState.state==='UPLOAD_COMPLETE';i++){
    await delay(1500);
    info=(await api(url)).data.attributes;
  }
  console.log('SCREEN',id,info.assetDeliveryState);
  assert.equal(info.assetDeliveryState.state,'COMPLETE');
  if(info.sourceFileChecksum) assert.equal(info.sourceFileChecksum.toLowerCase(),sourceFileChecksum);
}
const batch=products.filter(p=>!p.group);
for(let i=0;i<batch.length;i+=3) await Promise.all(batch.slice(i,i+3).map(upload));
for(const platform of Object.keys(refs)){
  const {item,review}=states[platform];
  if(review.attributes.state==='UNRESOLVED_ISSUES' && item.attributes.state==='REJECTED'){
    const result=await api('/v1/reviewSubmissionItems/'+item.id,'PATCH',{type:item.type,id:item.id,attributes:{resolved:true}});
    console.log('UPDATE',platform,result.data.attributes.state);
  }
}
const ios=refs.IOS;
const current=async()=> (await api('/v1/reviewSubmissions/'+ios+'/items?include=appStoreVersion,subscriptionVersion,inAppPurchaseVersion,subscriptionGroupVersion')).data;
for (const product of [...batch,products[9]]) {
  const {id,group,sub,path}=product;
  const data=(await api(path+'?include=versions'));
  const editions=data.included.filter(v=>v.type.endsWith('Versions'));
  assert.equal(editions.length,1);
  const version=editions[0];
  const name=group?'subscriptionGroupVersion':sub?'subscriptionVersion':'inAppPurchaseVersion';
  assert.equal(version.type,name+'s');
  console.log('PREPARE',id,data.data.attributes.state,version.attributes.state);
  if((await current()).some(i=>i.relationships[name]?.data?.id===version.id)) continue;
  const relationships={reviewSubmission:relate('reviewSubmissions',ios),[name]:relate(version.type,version.id)};
  const result=await api('/v1/reviewSubmissionItems','POST',{type:'reviewSubmissionItems',relationships});
  console.log('ATTACHED',id,result.data.attributes.state);
}
