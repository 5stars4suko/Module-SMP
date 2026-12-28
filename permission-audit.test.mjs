import test from 'node:test';
import assert from 'node:assert/strict';
import {PermissionFlagsBits as P,OverwriteType as O} from 'discord.js';
import {bitMask,diffBits,compareOverwrites,permissionCommand} from './permission-audit.mjs';
import {basePerms,permissionSet} from './templates.mjs';
import {layout} from './policy.mjs';
const guild={id:'guild',client:{user:{id:'bot'}}};
const ctx={env:{ownerIds:['owner','coowner']}};
const cfg={roles:Object.fromEntries([...new Set(Object.values(layout).flatMap(l=>l.roles))].map(n=>[n,n]))};
const find=(scope,name)=>permissionSet(ctx,guild,cfg,scope).find(o=>o.id===name);
test('permission check registers valid subcommand and current/all scope options',()=>{
 const json=permissionCommand().toJSON();
 assert.equal(json.name,'permission');assert.equal(json.options[0].name,'check');
 assert.deepEqual(json.options[0].options[0].choices.map(c=>c.value),['current','all']);
});
test('bitfield comparison finds missing moderation and unexpected admin bits',()=>{
 const expected=basePerms('Head Administrator');
 const actual=(bitMask(expected)&~P.MoveMembers)|P.Administrator;
 assert.deepEqual(diffBits(expected,actual),{missing:P.MoveMembers,extra:P.Administrator});
});
test('exact template overwrites produce no differences, including bitfield representation',()=>{
 const planned=permissionSet(ctx,guild,cfg,'waiting');
 const actual=planned.map(o=>({id:o.id,type:o.type,allow:{bitfield:bitMask(o.allow)},deny:{bitfield:bitMask(o.deny)}}));
 assert.deepEqual(compareOverwrites(planned,actual),[]);
});
test('tampered permissions identify missing denial and unexpected access grant',()=>{
 const expected=[{id:'applicant',type:O.Role,allow:[P.ViewChannel,P.Connect],deny:[P.Speak,P.Stream]}];
 const actual=[{id:'applicant',type:O.Role,allow:P.ViewChannel|P.Connect|P.Speak,deny:P.Stream},{id:'stranger',type:O.Member,allow:P.ViewChannel,deny:0n}];
 const diffs=compareOverwrites(expected,actual);
 assert.equal(diffs[0].allow.extra,P.Speak);assert.equal(diffs[0].deny.missing,P.Speak);assert.equal(diffs[1].kind,'unexpected');
});
test('missing role overwrite is detected',()=>assert.equal(compareOverwrites([{id:'r',type:O.Role,allow:[P.SendMessages],deny:[]}],[])[0].kind,'missing'));
test('private members can send only in writable channels; waiting room denies voice/video',()=>{
 assert.ok(find('private-read','SMP Member').deny.includes(P.SendMessages));
 assert.ok(find('private-write','SMP Member').allow.includes(P.SendMessages));
 assert.ok(find('waiting','SMP Applicant').deny.includes(P.Speak));
 assert.ok(find('waiting','SMP Applicant').deny.includes(P.Stream));
 assert.ok(find('current','SMP Applicant').deny.includes(P.Connect));
 assert.ok(find('current','SMP Applicant').allow.includes(P.Speak));
});
test('staff evaluations grant view only to the two ownership users and bot',()=>{
 const planned=permissionSet(ctx,guild,cfg,'ownership');
 assert.deepEqual(planned.filter(o=>o.allow.includes(P.ViewChannel)).map(o=>o.id).sort(),['bot','coowner','owner']);
});
