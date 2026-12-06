import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateOpportunityLifecycle} from './opportunity-lifecycle.mjs';

const now=Date.parse('2026-12-07T12:00:00Z');
const signal=(id,days,provider='source-'+id)=>({id,provider,publishedAt:new Date(now-days*86400000).toISOString()});

test('lifecycle detects an emerging multi-source opportunity and records its prior state',()=>{
 const opportunity={signalIds:['a','b']};
 const result=evaluateOpportunityLifecycle(opportunity,{signals:[signal('a',2),signal('b',1)],now,previousState:'nascent'});
 assert.equal(result.state,'emerging');
 assert.equal(result.previousState,'nascent');
 assert.equal(result.transition,'nascent->emerging');
 assert.equal(result.signalCount,2);
 assert.equal(result.sourceCount,2);
});

test('lifecycle revives a dormant hypothesis only after fresh observations arrive',()=>{
 const opportunity={signalIds:['a','b','c']};
 const result=evaluateOpportunityLifecycle(opportunity,{signals:[signal('a',3),signal('b',2),signal('c',1)],now,previousState:'dormant'});
 assert.equal(result.state,'revived');
 assert.equal(result.transition,'dormant->revived');
});

test('lifecycle does not fabricate history when there are no dated observations',()=>{
 const result=evaluateOpportunityLifecycle({signalIds:['a']},{signals:[{id:'a',provider:'source-a'}],now});
 assert.equal(result.firstSeen,null);
 assert.equal(result.lastSeen,null);
 assert.equal(result.state,'nascent');
 assert.equal(result.transition,null);
});

test('lifecycle marks a signal constellation dormant after a long evidence gap',()=>{
 const result=evaluateOpportunityLifecycle({signalIds:['a','b']},{signals:[signal('a',70),signal('b',65)],now,previousState:'maturing'});
 assert.equal(result.state,'dormant');
 assert.equal(result.transition,'maturing->dormant');
});
