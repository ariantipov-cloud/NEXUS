const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(n)?n:a));
const date=x=>{const v=x.publishedAt??x.published_at??x.observedAt??x.createdAt;const n=typeof v==='number'?(v<1e12?v*1000:v):Date.parse(v??'');return Number.isFinite(n)?n:null;};
export function evaluateOpportunityLifecycle(opportunity,{signals=[],now=Date.now(),previousState=null}={}){
 const ids=new Set((opportunity.signalIds??[]).map(String)),rows=signals.filter(x=>ids.has(String(x.id))).map(x=>({time:date(x),source:String(x.provider??x.source??'unknown')})).filter(x=>x.time!==null).sort((a,b)=>a.time-b.time);
 const times=rows.map(x=>x.time),firstSeen=times[0]??null,lastSeen=times.at(-1)??null,ageDays=firstSeen===null?0:Math.max(0,(now-firstSeen)/86400000),days=[...new Set(times.map(t=>new Date(t).toISOString().slice(0,10)))],split=times.length?times[Math.floor(times.length/2)]:0,older=times.filter(t=>t<=split).length,recent=times.filter(t=>t>split).length;
 const acceleration=clamp((recent/Math.max(1,older)-.65)/1.8),gapDays=lastSeen===null?Infinity:Math.max(0,(now-lastSeen)/86400000),sourceCount=new Set(rows.map(x=>x.source)).size;
 let state='nascent';
 if(lastSeen!==null&&gapDays>45)state='dormant';
 else if(lastSeen!==null&&gapDays>18)state='declining';
 else if(rows.length>=6&&ageDays>=21&&acceleration<.2)state='mature';
 else if(rows.length>=4&&days.length>=3)state='maturing';
 else if(rows.length>=2&&acceleration>=.35)state='accelerating';
 else if(rows.length>=2)state='emerging';
 if(['dormant','declining'].includes(previousState)&&gapDays<=7&&rows.length>0)state='revived';
 const stageRank={nascent:0,emerging:1,accelerating:2,maturing:3,mature:4,declining:2,dormant:1,revived:3};
 const momentum=clamp(.35*acceleration+.25*clamp(rows.length/8)+.2*clamp(days.length/7)+.2*clamp(sourceCount/4));
 return {state,previousState,transition:previousState&&previousState!==state?previousState+'->'+state:null,stageRank:stageRank[state],firstSeen:firstSeen?new Date(firstSeen).toISOString():null,lastSeen:lastSeen?new Date(lastSeen).toISOString():null,ageDays:Number(ageDays.toFixed(2)),daysActive:days.length,signalCount:rows.length,sourceCount,gapDays:Number.isFinite(gapDays)?Number(gapDays.toFixed(2)):null,acceleration:Number(acceleration.toFixed(4)),momentum:Number(momentum.toFixed(4)),limitations:['Lifecycle state is inferred from currently supplied observations.','Historical transitions require retained prior snapshots; no missing history is fabricated.']};
}
