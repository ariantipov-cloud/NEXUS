import test from 'node:test';
import assert from 'node:assert/strict';
import {isLocalOfferLocationMismatch} from './bridge-discovery.mjs';

test('rejects physical tours in another city when a coarse city is authorized',()=>{
 assert.equal(isLocalOfferLocationMismatch('Nha Trang, Khanh Hoa, Viet Nam',{title:'Rome sunrise excursion, guided city tour'}),true);
});

test('keeps local physical offers that explicitly name the authorized city',()=>{
 assert.equal(isLocalOfferLocationMismatch('Nha Trang, Khanh Hoa, Viet Nam',{title:'Sunrise excursion in Nha Trang'}),false);
});

test('does not geographically constrain globally applicable digital information',()=>{
 assert.equal(isLocalOfferLocationMismatch('Nha Trang, Khanh Hoa, Viet Nam',{title:'Global sunrise photography course and editing software'}),false);
});

test('does not reject candidates when no location was authorized',()=>{
 assert.equal(isLocalOfferLocationMismatch(null,{title:'Rome city tour'}),false);
});
