import {createProfile,createIntention,profileContext} from './profile-model.mjs';
import {createDiscoveryEngine} from './discovery-engine.mjs';
import {normalizeFeedback} from './feedback.mjs';
function requireUser(userId){if(typeof userId!=='string'||!userId.trim())throw new TypeError('Authenticated userId is required');return userId;}
export function createDiscoveryService({profiles,intentions,observations,matches,feedback,knowledge=null,engine=createDiscoveryEngine()}){
 if(!profiles||!intentions||!observations||!matches||!feedback)throw new TypeError('All repositories are required');
 return {
  async getContext(userId){requireUser(userId);const [profile,activeIntentions]=await Promise.all([profiles.get(userId),intentions.list(userId,{status:'active'})]);return profileContext(profile??{userId},activeIntentions);},
  async saveProfile(userId,input){requireUser(userId);const profile=createProfile({...input,userId});return profiles.upsert(userId,profile);},
  async addIntention(userId,input){requireUser(userId);const intention=createIntention({...input,userId});return intentions.insert(userId,intention);},
  async updateIntentionStatus(userId,intentionId,status){requireUser(userId);if(!['active','paused','completed','archived'].includes(status))throw new TypeError('Invalid intention status');const existing=await intentions.get(userId,intentionId);if(!existing)throw new Error('Intention not found');return intentions.update(userId,intentionId,{status});},
  async discover(userId,{limit=20}={}){requireUser(userId);const [profile,activeIntentions,recent,knowledgeGraph]=await Promise.all([profiles.get(userId),intentions.list(userId,{status:'active'}),observations.listRecent({limit:500}),knowledge?.listGraph?knowledge.listGraph(userId,{entityLimit:500,relationshipLimit:1000}):Promise.resolve({entities:[],relationships:[]})]);const result=await engine.discover({candidates:recent,profile:profile??{},intentions:activeIntentions,knowledgeGraph,limit});const byId=new Map(recent.map((candidate)=>[String(candidate.id),candidate]));const persisted=[];for(const item of result.items){const candidateId=item.id??item.evidence.find(x=>x.id)?.id;const row=await matches.upsert(userId,candidateId,item.score,item.match.explanations);persisted.push({...item,candidate:byId.get(String(candidateId))??null,matchRecordId:row.id});}return {items:persisted,scanned:recent.length,matched:persisted.length,diagnostics:result.diagnostics};},
  async recordFeedback(userId,input){requireUser(userId);const event=normalizeFeedback({...input,userId});const owned=await matches.getForUser(userId,event.candidateId);if(!owned)throw new Error('Candidate not found for this user');return feedback.insert(userId,{...event,candidateId:owned.id});}
 };
}
