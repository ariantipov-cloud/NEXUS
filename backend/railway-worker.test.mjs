import test from 'node:test';
import assert from 'node:assert/strict';
import {overlap,canonicalUrl,isMeaningfulInterest} from './railway-worker.mjs';

test('overlap requires evidence from the actual interest terms',()=>{
 assert.equal(overlap('photography','Photography workshop for beginners').coverage,1);
 assert.equal(overlap('photography cycling','Photography workshop for cyclists').coverage,0.5);
 assert.equal(overlap('photography cycling','Photography exhibition').coverage,0.5);
 assert.equal(overlap('photography cycling','A cooking class').coverage,0);
});
test('canonical URLs remove tracking parameters and fragments',()=>{
 assert.equal(canonicalUrl('https://EXAMPLE.com/event?utm_source=x&id=7#top'),'https://example.com/event?id=7');
});
test('invalid URLs are rejected',()=>assert.equal(canonicalUrl('not a url'),null));

test('generic news labels are not treated as search interests',()=>{
 assert.equal(isMeaningfulInterest('Новости'),false);
 assert.equal(isMeaningfulInterest('news updates'),false);
 assert.equal(isMeaningfulInterest('велосипеды'),true);
 assert.equal(isMeaningfulInterest('походы и горы'),true);
});
