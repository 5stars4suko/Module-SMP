import test from 'node:test';
import assert from 'node:assert/strict';
import {wavePayload,announcementEligible,queueAccepted,configureAccepted,deliverAccepted} from './accepted-announcements.mjs';
import {appCommands} from './applications.mjs';
test('acceptance settings are valid slash subcommands with existing channel selection',()=>{
 const commands=appCommands()[0].toJSON().options;
 const cmd=commands.find(s=>s.name==='accepted-channel');
 assert.equal(cmd.options[0].name,'channel');assert.equal(cmd.options[0].required,true);
 assert.deepEqual(cmd.options.find(o=>o.name==='types').choices.map(c=>c.value),['smp','staff','all']);
 assert.ok(commands.find(s=>s.name==='accepted-disable'));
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
test('existing pending applicants have an explicit publication consent command',()=>{
 const cmd=appCommands()[0].toJSON().options.find(c=>c.name==='publish-consent');
 assert.equal(cmd.options[0].name,'confirm');assert.equal(cmd.options[0].required,true);
});

const members=Array.from({length:10},(_,n)=>({applicant:'123456789012345678'+String(n),answers:{ign:'Player'+n,why:'Private answer'},public_consent:true,kind:'video'}));
test('one plain wave message includes exactly ten distinct names and no application answers',()=>{
 const msg=wavePayload('pub',1,members);
 assert.match(msg.content,/^\*\*Wave 1 accepted members:\*\*/);
 assert.equal(msg.content.split('\n').filter(l=>l.startsWith('•')).length,10);
 assert.equal(msg.embeds,undefined);assert.ok(msg.content.includes('Player0'));
 assert.ok(!msg.content.includes('Private answer'));assert.deepEqual(msg.allowedMentions.users,members.map(a=>a.applicant));
 assert.equal(wavePayload('pub',1,members).nonce,msg.nonce);
 assert.notEqual(wavePayload('pub',2,members).nonce,msg.nonce);
});
test('waves refuse fewer than ten and duplicate people',()=>{
 assert.throws(()=>wavePayload('pub',1,members.slice(0,9)),/ten unique/);
 assert.throws(()=>wavePayload('pub',1,[...members.slice(0,9),members[0]]),/ten unique/);
});
test('legacy templates fall back to welcome, and private IGN stays private',()=>{
 const input=members.map((a,n)=>n===0?{...a,public_consent:false}:a);
 const msg=wavePayload('pub',2,input,'Congrats {member} on {type}!');
 assert.match(msg.content,/Wave 2 accepted members/);assert.ok(msg.content.includes('Welcome to Module SMP'));
 assert.ok(!msg.content.includes('Player0'));assert.ok(msg.content.includes('Player1'));
});
test('wave worker waits at nine without reserving or sending',async()=>{
 let reserved=false;const ctx={env:{ids:{public:'pub'}}};
 const client={query:async(q)=>{
  if(q.startsWith('SELECT * FROM mb_accepted_config'))return {rows:[{types:'smp'}]};
  if(q.includes('FROM mb_accepted_waves'))return {rows:[]};
  if(q.includes('SELECT DISTINCT ON'))return {rows:members.slice(0,9)};
  if(q.startsWith('INSERT INTO mb_accepted_waves'))reserved=true;
  return {rows:[]};
 },release:()=>{}};
 ctx.db={connect:async()=>client};
 await deliverAccepted(ctx);assert.equal(reserved,false);
});
test('tenth acceptance reserves Wave 1, then a later batch becomes Wave 2; sent messages are plain text',async()=>{
 const all=Array.from({length:20},(_,n)=>({app_id:String(n+1),applicant:'12345678901234567'+String(n).padStart(2,'0'),kind:'video',answers:{ign:'Player'+n},forum_thread:'123'}));
 const jobs=new Map(all.map(a=>[a.app_id,'pending']));const waves=[];const sent=[];
 const config={guild:'pub',channel:'chan',message:'Welcome!',types:'smp'};
 const client={release(){},query:async(q,args=[])=>{
  if(q.startsWith('SELECT * FROM mb_accepted_config'))return {rows:[config]};
  if(q.includes('SELECT DISTINCT ON'))return {rows:all.filter(a=>jobs.get(a.app_id)==='pending').slice(0,10)};
  if(q.startsWith('SELECT COALESCE(max(wave_no)'))return {rows:[{n:String(waves.length+1)}]};
  if(q.startsWith('INSERT INTO mb_accepted_waves')){const w={guild:args[0],wave_no:args[1],app_ids:args[2],status:'pending',next_at:new Date(0)};waves.push(w);return {rows:[w]};}
  if(q.startsWith('SELECT * FROM mb_accepted_waves'))return {rows:waves.filter(w=>w.status==='pending').slice(0,1)};
  if(q.includes("SET status='batched'")){for(const id of args[0])jobs.set(id,'batched');}
  if(q.includes('FROM unnest'))return {rows:args[0].map(id=>all.find(x=>x.app_id===id))};
  if(q.startsWith("UPDATE mb_accepted_waves SET status='delivered'"))waves.find(w=>w.wave_no===args[1]).status='delivered';
  if(q.startsWith("UPDATE mb_accepted_jobs SET status='delivered'"))for(const id of args[0])jobs.set(id,'delivered');
  return {rows:[]};
 }};
 const guild={id:'pub',channels:{fetch:async()=>({guildId:'pub',type:0,permissionsFor:()=>({has:()=>true}),send:async payload=>{sent.push(payload);return {id:String(sent.length)}}})},roles:{fetch:async()=>new Map([['pub',{id:'pub'}]])},members:{fetchMe:async()=>({})}};
 const ctx={env:{ids:{public:'pub'}},db:{connect:async()=>client,query:async()=>({rows:[{config:{channels:{},roles:{}}}]})},client:{guilds:{cache:new Map([['pub',guild]])}}};
 await deliverAccepted(ctx);await deliverAccepted(ctx);await deliverAccepted(ctx);
 assert.equal(sent.length,2);assert.match(sent[0].content,/Wave 1 accepted members/);assert.match(sent[1].content,/Wave 2 accepted members/);
 assert.equal(sent[0].embeds,undefined);assert.equal(waves[0].status,'delivered');assert.equal(waves[1].status,'delivered');
});
