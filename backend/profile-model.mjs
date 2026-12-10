export function resolveProfileLocation(profile={}){
 if(profile?.privacy?.useLocation!==true)return null;
 const location=profile.location;
 if(typeof location==='string')return location.trim().slice(0,160)||null;
 if(!location||typeof location!=='object'||Array.isArray(location))return null;
 // Use only coarse city/region/country fields; never send street addresses or coordinates to search providers.
 const parts=[location.city,location.region,location.country].map(value=>String(value??'').trim()).filter(Boolean);
 return parts.join(', ').slice(0,160)||null;
}
export const intentionTopic=item=>[item.title,...(Array.isArray(item.keywords)?item.keywords.filter(x=>typeof x==='string').slice(0,6):[])].filter(Boolean).join(' ');
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(v);
const clean=(v,n=240)=>String(v??'').normalize('NFKC').trim().slice(0,n);
export function normalizeInterest(value,max=240){
 const raw=typeof value==='string'||typeof value==='number'?value:value&&typeof value==='object'&&!Array.isArray(value)?value.title??value.name??value.label??value.value??value.topic??'':'';
 return clean(raw,max);
}
const list=(v,max=30)=>[...new Set((Array.isArray(v)?v:[]).map(x=>normalizeInterest(x)).filter(Boolean))].slice(0,max);
const allowed=(v,values,fallback)=>values.includes(v)?v:fallback;
export function createProfile(input={}){
 const p={id:id(input.id)?input.id:undefined,userId:clean(input.userId,120),language:clean(input.language||'ru',12),timezone:clean(input.timezone||'UTC',64),interests:list(input.interests),exclusions:list(input.exclusions),preferredSources:list(input.preferredSources,20),location:input.location?{country:clean(input.location.country,80),region:clean(input.location.region,100),city:clean(input.location.city,100),radiusKm:Number.isFinite(input.location.radiusKm)?Math.max(0,Math.min(500,input.location.radiusKm)):null}:null,privacy:{useLocation:input.privacy?.useLocation===true,allowProfileLearning:input.privacy?.allowProfileLearning!==false,allowNotifications:input.privacy?.allowNotifications===true},createdAt:input.createdAt??null,updatedAt:input.updatedAt??null};
 return p;
}
export function createIntention(input={}){
 const title=clean(input.title,180);if(!title)throw new TypeError('Intention title is required');
 return {id:id(input.id)?input.id:undefined,userId:clean(input.userId,120),title,description:clean(input.description,1200),keywords:list(input.keywords,20),category:clean(input.category,60)||'general',location:input.location?clean(input.location,120):null,status:allowed(input.status,['active','paused','completed','archived'],'active'),priority:Number.isFinite(input.priority)?Math.max(1,Math.min(5,Math.round(input.priority))):3,expiresAt:input.expiresAt?new Date(input.expiresAt).toISOString():null,createdAt:input.createdAt??null,updatedAt:input.updatedAt??null};
}
export function profileContext(profile={},intentions=[]){
 const p=createProfile(profile);return {language:p.language,timezone:p.timezone,preferredSources:p.preferredSources,location:p.privacy.useLocation?p.location:null,savedLocation:p.location,privacy:{useLocation:p.privacy.useLocation,allowProfileLearning:p.privacy.allowProfileLearning,allowNotifications:p.privacy.allowNotifications},interests:p.interests,exclusions:p.exclusions,activeIntentions:intentions.map(createIntention).filter(x=>x.status==='active').map(({title,description,keywords,category,location,priority})=>({title,description,keywords,category,location,priority}))};
}
