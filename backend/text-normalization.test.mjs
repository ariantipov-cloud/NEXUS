import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeToken,normalizedTokens} from './text-normalization.mjs';
test('normalizes common Russian case and number variants',()=>{
 assert.equal(normalizeToken('велосипеды'),normalizeToken('велосипедными'));
 assert.equal(normalizeToken('экскурсии'),normalizeToken('экскурсией'));
 assert.equal(normalizeToken('рассветы'),normalizeToken('рассветом'));
});
test('normalizes English plurals and common verb forms without erasing word identity',()=>{
 assert.equal(normalizeToken('photographers'),normalizeToken('photographer'));
 assert.equal(normalizeToken('automations'),normalizeToken('automation'));
 assert.notEqual(normalizeToken('cycling'),normalizeToken('cooking'));
});
test('tokenizer returns unique normalized terms',()=>{
 assert.deepEqual(normalizedTokens('Велосипеды, велосипедами и экскурсии'),['велосипед','экскурс']);
});

test('normalizes Russian adjective forms into their lexical stems',()=>{
 assert.equal(normalizeToken('велосипедный'),'велосипед');
 assert.equal(normalizeToken('горный'),'гор');
 assert.equal(normalizeToken('Нячанга'),'нячанг');
});
