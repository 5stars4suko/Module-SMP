import {ChannelType as C,PermissionFlagsBits as P} from 'discord.js';
import {forms,formValid} from './policy.mjs';
import {reviewForumPost} from './forum-ai.mjs';
import {configureReviewChannel,getPublicReviewChannel} from './application-review-channel.mjs';
import {row,rows,tx,getLayout,embed,quiet,eph,requireOwner} from './core.mjs';
const tags={video:'Video Application',streamer:'Streamer Application',submitted:'Under Review',queued:'Interview',accepted:'Accepted',denied:'Denied'};
const statusKeys=['submitted','queued','accepted','denied'];
export const forumStatus=s=>s==='submitted'?'submitted':['queued','ready'].includes(s)?'queued':['accepted_pending_ack','accepted'].includes(s)?'accepted':s==='denied'?'denied':null;
export const forumConfig=(db,guild)=>row(db,'SELECT * FROM mb_application_forums WHERE guild=$1',[guild]);
export async function initApplicationForum(db){
 await db.query(`CREATE TABLE IF NOT EXISTS mb_application_forums(guild text PRIMARY KEY,channel text NOT NULL,tags jsonb NOT NULL);
 ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS forum_thread text;
 ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS forum_parent text;
 ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS forum_signature text;
 CREATE UNIQUE INDEX IF NOT EXISTS mb_apps_forum_thread ON mb_apps(forum_thread) WHERE forum_thread IS NOT NULL;`);
}
export function addForumCommands(builder){
 return builder.addSubcommandGroup(g=>g.setName('forum').setDescription('Manage SMP application forum submissions')
  .addSubcommand(s=>s.setName('setup').setDescription('Configure an existing SMP application forum (ownership)').addChannelOption(o=>o.setName('channel').setDescription('Existing application forum').addChannelTypes(C.GuildForum).setRequired(true)).addChannelOption(o=>o.setName('review_channel').setDescription('Private staff review channel (repair or replace)').addChannelTypes(C.GuildText)))
  .addSubcommand(s=>s.setName('disable').setDescription('Pause forum submissions (ownership)'))
  .addSubcommand(s=>s.setName('scan').setDescription('Process up to 50 existing active forum posts (ownership)'))
  .addSubcommand(s=>s.setName('submit').setDescription('Submit or retry the current forum post (author)')));
}
export function forumInstructions(kind){
 return kind==='video'?'Include your Minecraft username and a video URL (or attach your video).':'Write a short paragraph introducing yourself or explaining why you want to join, and include your channel analytics (paste stats or attach a screenshot).';
}
const instructions=()=> '**Module SMP applications**\nChoose either Video Application or Streamer Application. Write in your own style — no template required.\n\nVIDEO: '+forumInstructions('video')+'\n\nSTREAMER: '+forumInstructions('streamer')+'\n\nPosts are public and may be checked by AI. Do not include private information. Optional: Publish accepted: Yes. Staff make all decisions. If asked to add details, edit your post and run /application forum submit.';
export async function forumPanelPayload(db,guild){
 const cfg=await forumConfig(db,guild);
 return {embeds:[embed('🌌 SMP Member Applications',cfg?'Video and Streamer applications are now submitted in <#'+cfg.channel+'>. Choose the appropriate forum tag and follow the post guidelines. Staff applications remain below.':'SMP applications use the application forum. Ownership must configure it before new SMP applications can be submitted.')],components:[],allowedMentions:quiet};
}
async function refreshPanel(ctx,guild){
 const cfg=await getLayout(ctx.db,guild.id);
 if(!cfg?.messages?.['apply-smp'])return;
 const ch=await guild.channels.fetch(cfg.channels.apply),m=await ch.messages.fetch(cfg.messages['apply-smp']).catch(()=>null);
 if(m?.author.id===ctx.client.user.id)await m.edit(await forumPanelPayload(ctx.db,guild.id));
}
const normalize=s=>String(s).trim().toLowerCase().replace(/[?*_`]/g,'').replace(/\s+/g,' ');
export function parseForumPost(kind,content,attachments=[]){
 if(!['video','streamer'].includes(kind))throw Error('Select one application type tag.');
 const fields=forms[kind].fields,keys=new Map(fields.flatMap(([id,label])=>[[normalize(id),id],[normalize(label),id]]));
 keys.set('publish accepted','consent');
 const result={};let current=null;
 for(const line of String(content??'').split(/\r?\n/)){
  const match=line.match(/^\s*(?:[-#>]\s*)*(?:\*\*)?([^:]+?):(?:\*\*)?\s*(.*)$/);
  const key=match?keys.get(normalize(match[1])):null;
  if(key){if(Object.hasOwn(result,key))throw Error('Duplicate answer: '+key);current=key;result[key]=match[2].trim();continue;}
  if(current)result[current]+='\n'+line;
 }
 const answers=Object.fromEntries(fields.map(([id])=>[id,(result[id]??'').trim()]));
 // A directly attached video can stand in for the application-video/clip URL.
 const linkField=kind==='video'?'video':'clip';
 if(!answers[linkField]){
  const video=attachments.find(a=>String(a.contentType??'').startsWith('video/')||/\.(mp4|webm|mov)$/i.test(a.name??''));
  if(video?.url)answers[linkField]=video.url;
 }
 formValid(kind,answers);
 return {answers,publicConsent:/^yes$/i.test((result.consent??'').trim())};
}
export function taggedKind(applied,tagIds){
 const kinds=['video','streamer'].filter(k=>applied.includes(tagIds[k]));
 if(kinds.length!==1)throw Error('Choose exactly one Video Application or Streamer Application forum tag.');
 return kinds[0];
}
const inflight=new Set(),noticed=new Map();
const safeNotice=async(thread,text)=>{
 if(noticed.get(thread.id)===text)return;
 try{await thread.send({content:text,allowedMentions:quiet});noticed.set(thread.id,text);if(noticed.size>2000)noticed.delete(noticed.keys().next().value);}catch(e){console.error('Forum notice delivery',thread.id,e.code||e.message);}
};
// Forum starters are messages in the thread itself; never depend on the cached parent
// type (discord.js fetchStarterMessage can target the wrong channel when it is uncached).
export async function fetchForumStarter(thread,{sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 for(let n=0;n<3;n++){
  try{return await thread.messages.fetch({message:thread.id,force:true});}
  catch(e){
   if(![10003,10008].includes(Number(e.code)))throw Error('The bot cannot read the original forum post. Ask staff to check forum permissions.');
   if(n===2)throw Error('The original forum post is not available yet. Try /application forum submit again shortly.');
   await sleep(750*(n+1));
  }
 }
}
export function forumFailureMessage(e){
 const reason=String(e.message??'Unknown error').slice(0,300);
 const correction=/^Please include|^Choose exactly one/.test(reason);
 return 'Application not submitted: '+reason+(correction?'. Edit your post and run /application forum submit.':'');
}
export async function submitForumPost(ctx,thread,{automatic=false,actorId=null}={}){
 if(!thread?.isThread?.()||thread.guildId!==ctx.env.ids.public)throw Error('Use this inside a configured application forum post.');
 const config=await forumConfig(ctx.db,thread.guildId);
 if(!config||thread.parentId!==config.channel)throw Error('This is not the configured SMP application forum.');
 if(actorId&&actorId!==thread.ownerId)throw Error('Only the original post author can submit this application.');
 if(inflight.has(thread.id))return 'This post is already being processed; check again shortly.';
 inflight.add(thread.id);
 try{
  const existing=await row(ctx.db,'SELECT id FROM mb_apps WHERE forum_thread=$1',[thread.id]);if(existing)return 'Application #'+existing.id+' is already registered.';
  const starter=await fetchForumStarter(thread);
  if(!starter||starter.author.bot||starter.author.id!==thread.ownerId)throw Error('Only a human-authored original forum post can be submitted.');
  if(actorId&&actorId!==starter.author.id)throw Error('Only the original post author can submit this application.');
  const kind=taggedKind(thread.appliedTags,config.tags);
  const parsed=await reviewForumPost(kind,{title:thread.name,content:starter.content,attachments:[...starter.attachments.values()]});
  await getPublicReviewChannel(ctx);
  const a=await tx(ctx.db,'module:application-queue',async c=>{
   const current=await forumConfig(c,thread.guildId),layout=await getLayout(c,thread.guildId);
   if(!current||current.channel!==thread.parentId||!layout||layout.applicationsOpen===false)throw Error('Applications are closed.');
   const previous=await row(c,'SELECT id FROM mb_apps WHERE forum_thread=$1',[thread.id]);if(previous)return previous;
   const user=starter.author.id;
   if((await row(c,'SELECT smp FROM mb_access WHERE user_id=$1',[user]))?.smp)throw Error('You are already an SMP member.');
   if(await row(c,"SELECT 1 FROM mb_apps WHERE applicant=$1 AND status IN ('submitted','queued','ready','accepted_pending_ack')",[user]))throw Error('You already have an active application.');
   if(await row(c,"SELECT 1 FROM mb_apps WHERE applicant=$1 AND created>now()-interval '10 minutes'",[user]))throw Error('Please wait ten minutes between applications.');
   return row(c,'INSERT INTO mb_apps(applicant,kind,answers,public_consent,forum_thread,forum_parent) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[user,kind,parsed.answers,parsed.publicConsent,thread.id,thread.parentId]);
  });
  const msg='✅ Application #'+a.id+' submitted. Staff will review it privately. Changes to this post after submission do not change the saved application.';
  await safeNotice(thread,msg);return msg;
 }catch(e){
  if(automatic){console.error('Forum submission failed',thread.id,e.code||e.message);const msg=forumFailureMessage(e);await safeNotice(thread,msg);return msg;}
  throw e;
 }finally{inflight.delete(thread.id);}
}
export async function handleForumEvent(ctx,thread){
 if(!thread?.isThread?.()||thread.guildId!==ctx.env.ids.public)return;
 const config=await forumConfig(ctx.db,thread.guildId);
 if(config&&thread.parentId===config.channel)await submitForumPost(ctx,thread,{automatic:true});
}
export async function handleForumCommand(ctx,i){
 if(i.guildId!==ctx.env.ids.public)throw Error('Use the application forum commands in the public server.');
 const sub=i.options.getSubcommand();
 if(sub!=='submit')requireOwner(ctx.env,i);
 await i.deferReply({flags:eph});
 if(sub==='submit'){await i.editReply(await submitForumPost(ctx,i.channel,{actorId:i.user.id}));return;}
 if(sub==='disable'){
  await ctx.db.query('DELETE FROM mb_application_forums WHERE guild=$1',[i.guildId]);
  await refreshPanel(ctx,i.guild).catch(e=>console.error('Forum panel update',e.message));
  await i.editReply('Forum submissions paused. Existing applications remain in the review queue.');return;
 }
 if(sub==='setup'){
  const layout=await getLayout(ctx.db,i.guildId);if(!layout)throw Error('Run /module setup first.');
  const ch=await i.guild.channels.fetch(i.options.getChannel('channel',true).id,{force:true});
  if(!ch||ch.guildId!==i.guildId||ch.type!==C.GuildForum)throw Error('Select a forum channel in this server.');
  const liveRoles=await i.guild.roles.fetch(),community=liveRoles.get(layout.roles?.['Community Member']),everyone=liveRoles.get(i.guildId);
  if(![community,everyone].some(r=>r&&ch.permissionsFor(r)?.has(P.ViewChannel|P.SendMessages)))throw Error('Community members need View Channel and Send Messages (Create Posts) in this forum.');
  const me=await i.guild.members.fetchMe({force:true});
  if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.ReadMessageHistory|P.SendMessagesInThreads|P.ManageChannels|P.ManageThreads))throw Error('Module Bot needs View Channel, Read Message History, Send Messages in Threads, Manage Channels and Manage Threads in the forum.');
  const review=await configureReviewChannel(ctx,i.guild,{selected:i.options.getChannel('review_channel')?.id});
  const available=ch.availableTags.map(t=>({id:t.id,name:t.name,moderated:t.moderated,emoji:t.emoji??null}));
  for(const [key,name] of Object.entries(tags)){
   const existing=available.find(t=>t.name.toLowerCase()===name.toLowerCase());
   if(existing)existing.moderated=statusKeys.includes(key);
   else available.push({name,moderated:statusKeys.includes(key)});
  }
  if(available.length>20)throw Error('This forum has too many tags; free enough slots for the six application tags.');
  const updated=await ch.setAvailableTags(available,'Module SMP application forum');
  const mapping=Object.fromEntries(Object.entries(tags).map(([k,name])=>[k,updated.availableTags.find(t=>t.name.toLowerCase()===name.toLowerCase())?.id]));
  if(Object.values(mapping).some(v=>!v))throw Error('Discord did not return all required application tags.');
  await updated.setTopic(instructions(),'Module SMP application forum instructions');
  await ctx.db.query('INSERT INTO mb_application_forums(guild,channel,tags) VALUES($1,$2,$3) ON CONFLICT(guild) DO UPDATE SET channel=EXCLUDED.channel,tags=EXCLUDED.tags',[i.guildId,ch.id,mapping]);
  await refreshPanel(ctx,i.guild).catch(e=>console.error('Forum panel update',e.message));
  await i.editReply({content:'SMP applications now use <#'+ch.id+'>. The original SMP panel is disabled; staff application buttons are unchanged. Six application tags and post guidelines are configured. Private review channel: <#'+review.id+'>.',allowedMentions:quiet});return;
 }
 if(sub==='scan'){
  const cfg=await forumConfig(ctx.db,i.guildId);if(!cfg)throw Error('Configure the application forum first.');
  const ch=await i.guild.channels.fetch(cfg.channel,{force:true});
  if(!ch||ch.type!==C.GuildForum)throw Error('Configured forum is missing.');
  const active=await ch.threads.fetchActive();
  const threads=[...active.threads.values()].filter(t=>t.parentId===cfg.channel).slice(0,50);
  let n=0;for(const thread of threads){try{const res=await submitForumPost(ctx,thread);if(res.includes('submitted'))n++;}catch(e){console.error('Forum scan skipped',thread.id,e.message);}}
  await i.editReply('Scanned '+threads.length+' active forum posts; submitted '+n+' new applications. Previously registered posts were skipped. Invalid posts can be corrected and submitted by their author.');return;
 }
 throw Error('Unknown forum command.');
}
export async function forumStatusWorker(ctx){
 const cfg=await forumConfig(ctx.db,ctx.env.ids.public);if(!cfg)return;
 const list=await rows(ctx.db,"SELECT id,forum_thread,status,kind FROM mb_apps WHERE forum_parent=$1 AND forum_thread IS NOT NULL AND forum_signature IS DISTINCT FROM status ORDER BY id LIMIT 20",[cfg.channel]);
 for(const a of list){
  try{
   const thread=await ctx.client.guilds.cache.get(ctx.env.ids.public)?.channels.fetch(a.forum_thread,{force:true});
   if(!thread||!thread.isThread()||thread.parentId!==cfg.channel){await ctx.db.query('UPDATE mb_apps SET forum_signature=$2 WHERE id=$1',[a.id,a.status]);continue;}
   const status=forumStatus(a.status),next=cfg.tags[status];if(!next)continue;
   const old=thread.appliedTags.filter(t=>!Object.values(cfg.tags).includes(t));
   if(old.length>3)throw Error('Forum post has too many unrelated tags.');
   const wanted=[...old,cfg.tags[a.kind],next].filter(Boolean);
   if(wanted.length!==thread.appliedTags.length||wanted.some(t=>!thread.appliedTags.includes(t))){
    const archived=thread.archived;
    if(archived)await thread.setArchived(false,'Update application status');
    try{await thread.setAppliedTags(wanted,'Module SMP application status');}finally{if(archived)await thread.setArchived(true,'Restore previous archive state').catch(()=>{});}
   }
   await ctx.db.query('UPDATE mb_apps SET forum_signature=$2 WHERE id=$1',[a.id,a.status]);
  }catch(e){console.error('Forum status update',a.id,e.code||e.message);}
 }
}
