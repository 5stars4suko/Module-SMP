import test from 'node:test';
import assert from 'node:assert/strict';
import {ChannelType as C,PermissionFlagsBits as P,PermissionsBitField,Collection} from 'discord.js';
import {getPublicReviewChannel,configureReviewChannel,validateReviewChannel} from './application-review-channel.mjs';
import {fetchForumStarter,forumFailureMessage} from './application-forum.mjs';
const missing=()=>Object.assign(Error('Unknown Channel'),{code:10003});
function fixture({stale=true,publicChannel=false,extra=false}={}){
 const cfg={channels:{'application-review':'old','apply':'apply'},roles:{Moderator:'mod'}};
 const queries=[];
 const db={query:async(q,args)=>{queries.push([q,args]);return {rows:q.startsWith('SELECT config')?[{config:structuredClone(cfg)}]:[]};},connect:async()=>({...db,release(){}})};
 const everyone={id:'guild'},me={id:'bot'},g={id:'guild',roles:{everyone},members:{fetchMe:async()=>me}};
 const perm=new PermissionsBitField([P.ViewChannel,P.SendMessages,P.EmbedLinks,P.ReadMessageHistory]);
 const channel={id:'new',name:'application-review',guildId:g.id,type:C.GuildText,guild:g,permissionsFor:subject=>subject===everyone?new PermissionsBitField(publicChannel?P.ViewChannel:0n):perm,permissionOverwrites:{cache:new Collection(extra?[['guest',{id:'guest',allow:new PermissionsBitField(P.ViewChannel)}]]:[])}};
 g.channels={fetch:async id=>{if(!id)return new Collection([[channel.id,channel]]);if(id===channel.id)return channel;if(id==='old'&&!stale)return {...channel,id:'old'};throw missing();}};
 const ctx={db,env:{ids:{public:'guild'},ownerIds:['owner','coowner']},client:{user:{id:'bot'},guilds:{cache:new Collection([['guild',g]])}}};
 return {ctx,g,channel,cfg,queries};
}
test('forum starter fetches from the thread, even if parent is absent',async()=>{
 const data={id:'thread'};
 const thread={id:'thread',messages:{fetch:async opts=>{assert.deepEqual(opts,{message:'thread',force:true});return data;}},fetchStarterMessage:()=>{throw Error('Wrong route');}};
 assert.equal(await fetchForumStarter(thread),data);
});
test('new thread retries temporary Unknown Channel instead of blaming the application',async()=>{
 let count=0;const thread={id:'thread',messages:{fetch:async()=>{if(++count<3)throw missing();return {id:'thread'};}}};
 assert.equal((await fetchForumStarter(thread,{sleep:async()=>{}})).id,'thread');assert.equal(count,3);
});
test('stale review channel gets actionable error without edit-post instructions',async()=>{
 const {ctx}=fixture();
 await assert.rejects(getPublicReviewChannel(ctx),e=>{assert.match(e.message,/review_channel/);assert.doesNotMatch(forumFailureMessage(e),/Edit your post/);return true;});
 assert.match(forumFailureMessage(Error('Please include your Minecraft username')),/Edit your post/);
});
test('setup recovers unique private canonical review channel and resets active records',async()=>{
 const {ctx,g,queries}=fixture();
 assert.equal((await configureReviewChannel(ctx,g)).id,'new');
 const saved=queries.find(([q])=>q.startsWith('INSERT INTO mb_layout'));assert.equal(saved[1][2].channels['application-review'],'new');
 assert.ok(queries.some(([q])=>q.startsWith('UPDATE mb_apps SET pub_message=NULL')));
});
test('explicit binding rejects public or extra-role visibility without writing the layout',async()=>{
 for(const opts of [{publicChannel:true},{extra:true}]){
  const {ctx,g,queries}=fixture(opts);
  await assert.rejects(configureReviewChannel(ctx,g,{selected:'new'}),/must be private/);
  assert.ok(!queries.some(([q])=>q.startsWith('INSERT INTO mb_layout')));
 }
});
test('valid saved review channel is reused without rewriting existing applications',async()=>{
 const {ctx,g,queries}=fixture({stale:false});
 assert.equal((await configureReviewChannel(ctx,g)).id,'old');
 assert.ok(!queries.some(([q])=>q.startsWith('UPDATE mb_apps')));
});
