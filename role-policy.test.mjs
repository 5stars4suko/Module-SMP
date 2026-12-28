import test from 'node:test';
import assert from 'node:assert/strict';
import {adminRoleBlockers,roleIssue,hasBit,ADMIN_BIT,MANAGE_ROLES_BIT} from './role-policy.mjs';
const role=(id,bitfield=0n,extra={})=>({id,name:id,permissions:{bitfield},managed:false,...extra});
const bot=(pos=10,canManage=true)=>({permissions:{has:x=>x===MANAGE_ROLES_BIT&&canManage},roles:{highest:{name:'Module Bot',comparePositionTo:r=>pos-r.position}}});
test('ordinary roles without Administrator cannot block ownership evaluations',()=>{
 assert.deepEqual(adminRoleBlockers([role('Head Administrator',MANAGE_ROLES_BIT),role('Owner',1024n)],'bot'),[]);
});
test('only the actual bot integration role is exempt from Administrator check',()=>{
 const module=role('bot-role',ADMIN_BIT,{managed:true,tags:{botId:'bot'}});
 const other=role('other-bot',ADMIN_BIT,{managed:true,tags:{botId:'another'}});
 const normal=role('Module Bot',ADMIN_BIT);
 assert.deepEqual(adminRoleBlockers([module,other,normal], 'bot').map(r=>r.id),['other-bot','Module Bot']);
});
test('deleted cached Administrator role is not used when inspecting the fresh list',()=>{
 const stale=role('deleted-admin',ADMIN_BIT);
 const fetched=[role('current-staff',MANAGE_ROLES_BIT)];
 assert.equal(adminRoleBlockers([stale,...fetched],'bot').length,1);
 assert.equal(adminRoleBlockers(fetched,'bot').length,0);
});
test('role assignment distinguishes deleted, administered, hierarchy and permission problems',()=>{
 assert.match(roleIssue(null,bot()),/missing/);
 assert.match(roleIssue(role('staff',ADMIN_BIT,{position:1}),bot()),/Administrator/);
 assert.match(roleIssue(role('staff',0n,{position:10}),bot()),/above/);
 assert.match(roleIssue(role('staff',0n,{position:1}),bot(10,false)),/Manage Roles/);
 assert.equal(roleIssue(role('staff',0n,{position:1}),bot()),null);
 assert.equal(roleIssue(role('staff',ADMIN_BIT,{position:1}),bot(),{adding:false}),null);
});
