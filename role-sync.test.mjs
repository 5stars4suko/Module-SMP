import test from 'node:test';
import assert from 'node:assert/strict';
import {syncAll} from './core.mjs';
import {layout} from './policy.mjs';
test('a blocked role in public does not stop role synchronization elsewhere',async()=>{
 const ids={public:'pub',interview:'int',staff:'staff',private:'priv'},assigned=[];
 const env={ids,ownerIds:['owner','coowner']};
 const config={};
 const guilds=new Map(Object.entries(ids).map(([type,id])=>{
  const names=layout[type].roles,roles=new Map(names.map(name=>[name,{id:name,name,managed:false,permissions:{bitfield:0n},position:id==='pub'?20:1}]));
  config[id]={roles:Object.fromEntries(names.map(n=>[n,n]))};
  const cache=new Map();
  const member={user:{bot:false},roles:{cache,add:async role=>{cache.set(role.id,role);assigned.push(id+':'+role.name)},remove:async()=>{}}};
  const bot={permissions:{has:()=>true},roles:{highest:{name:'Bot',comparePositionTo:r=>10-r.position}}};
  return [id,{id,name:type,roles:{fetch:async()=>roles},members:{fetch:async()=>member,fetchMe:async()=>bot}}];
 }));
 const db={query:async(q,args)=>{
  if(q.startsWith('SELECT config'))return {rows:[{config:config[args[0]]}]};
  if(q.startsWith('SELECT * FROM mb_staff'))return {rows:[{rank:'Head Administrator'}]};
  return {rows:[]};
 }};
 await assert.rejects(syncAll({env,db,client:{guilds:{cache:guilds}}},'staffmember'),/public.*above/);
 assert.ok(assigned.includes('int:Head Administrator'));
 assert.ok(assigned.includes('staff:Head Administrator'));
 assert.ok(assigned.includes('priv:Head Administrator'));
});
