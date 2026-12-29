import test from 'node:test';
import assert from 'node:assert/strict';
import {welcomeCommand,renderWelcome,sendWelcome,handleWelcome,defaultWelcome} from './welcome.mjs';
import {ChannelType as C,PermissionFlagsBits as P} from 'discord.js';
const member={id:'123456789012345678',user:{username:'Player',bot:false},guild:{id:'pub',name:'Module SMP',memberCount:42}};
test('welcome commands serialize; setup requires channel and supports message/style',()=>{
 const commands=welcomeCommand().toJSON().options;
 assert.deepEqual(commands.map(c=>c.name),['setup','status','preview','disable']);
 assert.equal(commands[0].options[0].required,true);
 assert.deepEqual(commands[0].options[2].choices.map(c=>c.value),['text','embed']);
});
test('welcome content expands all supported placeholders and pings only the joining member',()=>{
 const payload=renderWelcome('Hi {member} ({username}), welcome to {server}, #{membercount}! @everyone',member);
 assert.equal(payload.content,'Hi <@123456789012345678> (Player), welcome to Module SMP, #42! @everyone');
 assert.deepEqual(payload.allowedMentions,{parse:[],users:[member.id],repliedUser:false});
});
test('embed preview suppresses notifications and renders the same message',()=>{
 const payload=renderWelcome(defaultWelcome,member,'embed',true);
 assert.equal(payload.content,'<@'+member.id+'>');assert.equal(payload.embeds[0].toJSON().description,renderWelcome(defaultWelcome,member).content);
 assert.deepEqual(payload.allowedMentions.parse,[]);assert.equal(payload.allowedMentions.users,undefined);
 assert.throws(()=>renderWelcome('{server}'.repeat(400),member),/2,000/);
});
test('join event reads per-guild configuration and ignores bots or unconfigured guilds',async()=>{
 const sends=[];let queries=0;const cfg={channel:'welcome',message:'Hello {member}',style:'text'};
 const ctx={env:{ids:{public:'pub',staff:'staff'}},db:{query:async(q,args)=>{queries++;return {rows:args[0]==='pub'?[cfg]:[]};}}};
 const guild={...member.guild,channels:{fetch:async id=>({id,guildId:'pub',type:C.GuildText,permissionsFor:()=>({has:bits=>bits===(P.ViewChannel|P.SendMessages)}),send:async p=>sends.push(p)})},members:{fetchMe:async()=>({})}};
 assert.equal(await sendWelcome(ctx,{...member,guild}),true);
 assert.equal(sends.length,1);assert.equal(sends[0].content,'Hello <@'+member.id+'>');
 assert.equal(await sendWelcome(ctx,{...member,guild:{...guild,id:'staff'}}),false);
 assert.equal(await sendWelcome(ctx,{...member,guild,user:{...member.user,bot:true}}),false);
 assert.equal(await sendWelcome(ctx,{...member,guild:{...guild,id:'other'}}),false);
 assert.equal(queries,2);
});
test('nonowners cannot change welcome settings',async()=>{
 const ctx={env:{ids:{public:'pub'},ownerIds:['owner','coowner']}};
 await assert.rejects(handleWelcome(ctx,{isChatInputCommand:()=>true,commandName:'welcome',user:{id:'guest'},guildId:'pub'}),/Only the configured/);
});
