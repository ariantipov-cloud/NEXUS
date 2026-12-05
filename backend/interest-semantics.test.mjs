import test from 'node:test';
import assert from 'node:assert/strict';
import {interestCoverage} from './interest-semantics.mjs';

test('bike tour evidence can satisfy bicycle and excursion interests',()=>{
 assert.equal(interestCoverage('велосипеды','велотур по Нячангу').coverage,1);
 assert.equal(interestCoverage('экскурсии','велотур по Нячангу').coverage,1);
});
test('mountain route aliases retain both mountain and bicycle constraints',()=>{
 assert.equal(interestCoverage('велосипеды','горный веломаршрут Нячанг').coverage,1);
 assert.equal(interestCoverage('горы Нячанг','горный веломаршрут Нячанг').coverage,1);
 assert.equal(interestCoverage('горы Нячанг','веломаршрут по побережью в Камрани').coverage,0);
});
test('sunrise excursion aliases connect morning tours to both interests',()=>{
 assert.equal(interestCoverage('рассветы','рассветная экскурсия').coverage,1);
 assert.equal(interestCoverage('рассветы','утренний хоккей').coverage,0);
 assert.equal(interestCoverage('экскурсии','утренний тур').coverage,1);
});

test('short technical interests remain matchable',()=>{
 assert.equal(interestCoverage('AI','AI research tools').coverage,1);
});

test('mountain excursion phrasing matches both mountain and Nha Trang interests',()=>{
 assert.equal(interestCoverage('горы Нячанг','горная экскурсия Нячанг').coverage,1);
});
