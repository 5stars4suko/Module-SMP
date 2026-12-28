import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptedPayload,announcementEligible,queueAccepted,configureAccepted} from './accepted-announcements.mjs';
import {appCommands} from './applications.mjs';
test('acceptance settings are valid slash subcommands with existing channel selection',()=>{
 const commands=appCommands()[0].toJSON().options;
 const cmd=commands.find(s=>s.name==='accepted-channel');
 assert.equal(cmd.options[0].name,'channel');assert.equal(cmd.options[0].required,true);
 assert.deepEqual(cmd.options.find(o=>o.name==='types').choices.map(c=>c.value),['smp','staff','all']);
 assert.ok(commands.find(s=>s.name==='accepted-disable'));
});
test('announcement only includes public name/type and allows only applicant mention',()=>{
 const applicant='123456789012345678';
 const msg=acceptedPayload({id:'987',kind:'video',applicant,answers:{secret:'private answer'},reason:'private note'},'Congrats {member} on your {type} application @everyone!');
 assert.equal(msg.content,'Congrats <@123456789012345678> on your Video application @everyone!');
 assert.deepEqual(msg.allowedMentions.users,[applicant]);assert.deepEqual(msg.allowedMentions.parse,[]);
 assert.equal(msg.nonce,'mbacc-987');assert.equal(msg.enforceNonce,true);
 assert.ok(!msg.content.includes('private'));
});
test('custom announcement without member placeholder still mentions the applicant',()=>{
 const msg=acceptedPayload({id:'1',kind:'streamer',applicant:'123456789012345678'},'Congratulations!');
 assert.equal(msg.content,'<@123456789012345678> Congratulations!');
 assert.throws(()=>acceptedPayload({id:'1',kind:'video',applicant:'123456789012345678'},'{member}'.repeat(100)),/too long/);
});
test('SMP-only default rejects staff announcements unless explicitly configured',()=>{
 assert.equal(announcementEligible('video','smp'),true);assert.equal(announcementEligible('streamer','smp'),true);
 assert.equal(announcementEligible('helper','smp'),false);assert.equal(announcementEligible('partner','staff'),true);
 assert.equal(announcementEligible('helper','all'),true);assert.equal(announcementEligible('written','all'),false);
});
test('final acceptance queue is disabled until channel configured; filters and inserts idempotently',async()=>{
 const env={ids:{public:'pub'}};
 const calls=[];
 let cfg=null;
 const db={query:async(sql,args)=>{calls.push([sql,args]);return {rows:sql.startsWith('SELECT')&&cfg?[cfg]:[]};}};
 await queueAccepted(db,env,{id:'1',kind:'video'});assert.equal(calls.length,1);
 cfg={channel:'chan',message:'Congrats {member}',types:'smp'};
 calls.length=0;await queueAccepted(db,env,{id:'2',kind:'helper'});assert.equal(calls.length,1);
 calls.length=0;await queueAccepted(db,env,{id:'3',kind:'video'});
 assert.equal(calls.length,2);assert.match(calls[1][0],/ON CONFLICT\(app_id\) DO NOTHING/);
 assert.deepEqual(calls[1][1],['3','pub','chan','Congrats {member}']);
});
test('nonowners and wrong guild cannot configure public announcements',async()=>{
 const ctx={env:{ownerIds:['owner','coowner'],ids:{public:'pub'}}};
 await assert.rejects(configureAccepted(ctx,{user:{id:'member'},guildId:'pub'},'accepted-channel'),/Only the configured/);
 await assert.rejects(configureAccepted(ctx,{user:{id:'owner'},guildId:'staff'},'accepted-channel'),/public server/);
});
test('consented accepted application includes every submitted question and answer in an embed',()=>{
 const app={id:'109',kind:'video',applicant:'123456789012345678',public_consent:true,
  answers:{ign:'ExamplePlayer',video:'https://example.com/application',channel:'https://example.com/channel',why:'Community',plans:'Build videos',private_note:'not a submitted field'},reason:'never publish this',reviewer:'private reviewer'};
 const payload=acceptedPayload(app);
 const e=payload.embeds[0].toJSON();
 assert.equal(e.title,'Accepted Application — Video');
 assert.deepEqual(e.fields.map(f=>f.value),['ExamplePlayer','https://example.com/application','https://example.com/channel','Community','Build videos']);
 assert.ok(!JSON.stringify(e).includes('private_note'));assert.ok(!JSON.stringify(e).includes('never publish this'));assert.ok(!JSON.stringify(e).includes('private reviewer'));
});
test('older application answers remain private without affirmative consent',()=>{
 const app={id:'109',kind:'video',applicant:'123456789012345678',public_consent:false,answers:{ign:'PrivateApplicant'}};
 assert.equal(acceptedPayload(app).embeds,undefined);
});
test('known private invite links in consented answers are omitted',()=>{
 const app={id:'109',kind:'video',applicant:'123456789012345678',public_consent:true,answers:{ign:'Example',video:'https://example.com/app',channel:'https://example.com/channel',why:'https://discord.gg/privateCode',plans:'Build videos'}};
 const e=acceptedPayload(app,undefined,['https://discord.gg/privateCode']).embeds[0].toJSON();
 assert.equal(e.fields[3].value,'[private invite omitted]');
});
test('existing pending applicants have an explicit publication consent command',()=>{
 const cmd=appCommands()[0].toJSON().options.find(c=>c.name==='publish-consent');
 assert.equal(cmd.options[0].name,'confirm');assert.equal(cmd.options[0].required,true);
});
