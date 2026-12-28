import test from 'node:test';
import assert from 'node:assert/strict';
import {ChannelType as C,PermissionFlagsBits as P} from 'discord.js';
import {permissionCommand,rankRepairPlan,repairGuild,bitMask,handlePermission} from './permission-audit.mjs';
import {basePerms,permissionSet} from './templates.mjs';
import {layout} from './policy.mjs';

test('permission fix requires explicit confirmation and supports all servers',()=>{
 const fix=permissionCommand().toJSON().options.find(s=>s.name==='fix');
 assert.equal(fix.options[0].name,'confirm');assert.equal(fix.options[0].required,true);
 assert.deepEqual(fix.options[1].choices.map(c=>c.value),['current','all']);
});
test('rank repair uses only occupied staff rank slots and refuses inaccessible roles',()=>{
 const bot={permissions:{has:()=>true},roles:{highest:{name:'Bot',comparePositionTo:r=>20-r.rawPosition}}};
 const r=(id,rawPosition)=>({id,name:id,rawPosition,managed:false,permissions:{bitfield:0n}});
 assert.deepEqual(rankRepairPlan([r('owner',2),r('admin',7),r('helper',1)],bot).moves,[{role:'owner',position:7},{role:'admin',position:2},{role:'helper',position:1}]);
 assert.ok(rankRepairPlan([r('owner',21),r('admin',7)],bot).blocked);
 assert.ok(rankRepairPlan([r('owner',7),r('admin',7)],bot).blocked);
});
test('permission fix rejects unconfirmed changes before any server operations',async()=>{
 const ctx={env:{ownerIds:['owner','coowner']}};
 const i={isChatInputCommand:()=>true,commandName:'permission',user:{id:'owner'},options:{getSubcommand:()=> 'fix',getString:()=> 'no'}};
 await assert.rejects(handlePermission(ctx,i),/Type FIX/);
});
function mockGuild({missing=false,untrackedSynced=false}={}){
 const type='public',defs=layout[type],guild={id:'pub',name:'Public',ownerId:'owner',client:{user:{id:'bot'}}};
 const ctx={env:{ids:{public:'pub'},ownerIds:['owner','coowner']}},cfg={roles:{},channels:{},categories:{}};
 const roles=new Map(),channels=new Map(),modified=[];
 const names=defs.roles;
 for(let n=0;n<names.length;n++){
  const name=names[n],id='role-'+n,rawPosition=names.length-n;
  cfg.roles[name]=id;
  if(missing&&name==='Helper')continue;
  const role={id,name,rawPosition,managed:false,permissions:{bitfield:bitMask(basePerms(name))},comparePositionTo:r=>rawPosition-r.rawPosition,setPermissions:async(bits)=>{modified.push('role:'+name);role.permissions.bitfield=bitMask(bits);}};
  if(name==='Moderator')role.permissions.bitfield&=~P.MoveMembers;
  roles.set(id,role);
 }
 function createChannel(name,id,type,scope,parentId){
  const ch={id,name,type,parentId,permissionOverwrites:{cache:new Map(),set:async expected=>{modified.push('channel:'+name);ch.permissionOverwrites.cache=new Map(expected.map(o=>[o.id,o]));}}};
  ch.permissionOverwrites.cache=new Map(permissionSet(ctx,guild,cfg,scope).map(o=>[o.id,o]));
  channels.set(id,ch);
  return ch;
 }
 for(const [area,items] of defs.areas){
  const catId='cat-'+area;cfg.categories[area]=catId;const cat=createChannel(area,catId,C.GuildCategory,'ownership');
  if(untrackedSynced&&area==='COMMUNITY')cat.permissionOverwrites.cache.delete('owner');
  for(const [name,scope,voice] of items){const id='ch-'+name;cfg.channels[name]=id;const ch=createChannel(name,id,voice?C.GuildVoice:C.GuildText,scope,catId);if(name==='general')ch.permissionOverwrites.cache.delete('pub');}
 }
 if(untrackedSynced)channels.set('other',{id:'other',name:'unmanaged',type:C.GuildText,parentId:'cat-COMMUNITY',permissionsLocked:true});
 const bot={permissions:{has:()=>true},roles:{highest:{name:'Bot',comparePositionTo:r=>100-r.rawPosition}}};
 guild.roles={fetch:async()=>roles,setPositions:async()=>{throw Error('Unexpected reorder')}};
 guild.channels={fetch:async id=>id?channels.get(id):channels};
 guild.members={fetchMe:async()=>bot};
 ctx.db={query:async()=>({rows:[{config:cfg}]})};
 return {ctx,guild,modified};
}
test('repair restores only drifted managed role/channel and leaves other assets untouched',async()=>{
 const {ctx,guild,modified}=mockGuild();
 const result=await repairGuild(ctx,guild,'public');
 assert.deepEqual(modified,['role:Moderator','channel:general']);
 assert.equal(result.changed,2);
});
test('missing roles prevent channel changes, and unrelated synced child protects category',async()=>{
 let {ctx,guild,modified}=mockGuild({missing:true});
 const r=await repairGuild(ctx,guild,'public');
 assert.deepEqual(modified,['role:Moderator']);assert.ok(r.blocked>0);
 ({ctx,guild,modified}=mockGuild({untrackedSynced:true}));
 const r2=await repairGuild(ctx,guild,'public');
 assert.ok(!modified.includes('channel:COMMUNITY'));
 assert.ok(r2.lines.some(s=>s.includes('unrelated synced child')));
});
