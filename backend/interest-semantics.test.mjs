import test from 'node:test';
import assert from 'node:assert/strict';
import {interestCoverage,interestBridgeEvidence} from './interest-semantics.mjs';

test('Russian inflections are normalized without domain synonym rules',()=>{
 assert.equal(interestCoverage('велосипеды','велосипедный маршрут').coverage,1);
 assert.equal(interestCoverage('фотографы','работа фотографов').coverage,1);
});
test('unrelated concepts are not made equivalent by a hand-written alias',()=>{
 assert.equal(interestCoverage('рассветы','утренний хоккей').coverage,0);
 assert.equal(interestCoverage('экскурсии','утренний тур').coverage,0);
 assert.equal(interestCoverage('велосипеды','горный маршрут').coverage,0);
});
test('location overlap cannot satisfy a missing subject term',()=>{
 assert.equal(interestCoverage('горы Нячанг','веломаршрут по побережью в Нячанге').coverage,0.5);
});
test('short technical interests remain matchable',()=>{
 assert.equal(interestCoverage('AI','AI research tools').coverage,1);
});
test('interest coverage preserves arrays of canonical profile interests',()=>{
 assert.equal(interestCoverage(['nature','swimming'],'natural beach outdoor recreation nature walking swimming').coverage,1);
});
test('semantic coverage accepts name- and topic-shaped interests',()=>{
 assert.equal(interestCoverage({name:'велосипеды'},'велосипедный маршрут').coverage,1);
 assert.equal(interestCoverage({topic:'горы Нячанг'},'горы Нячанга').coverage,1);
});

test('interest bridge evidence requires both interests in one statement',()=>{
 assert.equal(interestBridgeEvidence('photography','cycling','Photography exhibition. Cycling event schedule.').matched,false);
 assert.equal(interestBridgeEvidence('photography','cycling',['Photography exhibition','Cycling event schedule']).matched,false);
 assert.equal(interestBridgeEvidence('photography','cycling','Photography for cycling events.').matched,true);
});
