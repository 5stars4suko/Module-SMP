import test from 'node:test';
import assert from 'node:assert/strict';
import {layout,forms,questions,helperQuestions,partnerQuestions,formValid,quotaOutcome,ranks,targets} from './policy.mjs';
test('only four Module server templates exist',()=>assert.deepEqual(Object.keys(layout),['public','interview','staff','private']));
test('private template has exactly ten channels and three writable text channels',()=>{
 const channels=layout.private.areas.flatMap(a=>a[1]);assert.equal(channels.length,10);
 assert.deepEqual(channels.filter(x=>x[1]==='private-write').map(x=>x[0]).sort(),['general','inactivity-excuses','whitelist']);
});
test('interview voice rooms and staff-only records',()=>{
 const channels=layout.interview.areas.flatMap(a=>a[1]);assert.equal(channels.find(x=>x[0]==='Current Interview')[1],'current');assert.equal(channels.find(x=>x[0]==='Interview Waiting Room')[1],'waiting');assert.equal(channels.find(x=>x[0]==='application-records')[1],'review');
});
test('ownership only evaluation and promotions',()=>{const channels=layout.staff.areas.flatMap(a=>a[1]);for(const name of ['staff-evaluations','promotions-demotions'])assert.equal(channels.find(x=>x[0]===name)[1],'ownership');});
test('only approved application types and valid form sizes',()=>{assert.deepEqual(Object.keys(forms),['video','streamer','helper','partner']);for(const f of Object.values(forms)){assert.equal(f.fields.length,5);for(const [,label] of f.fields)assert.ok(label.length<=45);}assert.equal(questions.length,20);assert.equal(helperQuestions.length,15);assert.equal(partnerQuestions.length,15);});
test('video application rejects non-http links and missing answers',()=>{const good={ign:'Nox1ous_',video:'https://example.com/video',channel:'https://example.com/channel',why:'Community',plans:'Videos'};assert.equal(formValid('video',good),true);assert.throws(()=>formValid('video',{...good,video:'javascript:alert(1)'}));assert.throws(()=>formValid('video',{...good,ign:'bad name'}));assert.throws(()=>formValid('written',{}));});
test('successful weeks preserve strikes and missed weeks reset the streak',()=>{assert.deepEqual(quotaOutcome({tickets:2},{tickets:2},{strikes:2,streak:2}),{outcome:'met',strikes:2,streak:3});assert.deepEqual(quotaOutcome({tickets:2},{tickets:1},{strikes:2,streak:2}),{outcome:'missed',strikes:3,streak:0});assert.deepEqual(quotaOutcome({tickets:2},{},{exempt:true,strikes:2,streak:2}),{outcome:'exempt',strikes:2,streak:2});});
test('staff rank ladder keeps both trial ranks and exempts ownership',()=>{assert.ok(ranks.includes('Trial Moderator'));assert.ok(ranks.includes('Trial Administrator'));assert.equal(targets.Owner,undefined);assert.equal(targets['Co-Owner'],undefined);});
