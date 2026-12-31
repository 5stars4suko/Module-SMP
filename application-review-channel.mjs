import {ChannelType as C,PermissionFlagsBits as P} from 'discord.js';
import {getLayout,saveLayout,tx} from './core.mjs';
const name='application-review';
const reviewerRoles=['Owner','Co-Owner','Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'];
const missingCodes=[10003,50001];
export function validateReviewChannel(ctx,cfg,ch,guildId){
 if(!ch||ch.guildId!==guildId||ch.type!==C.GuildText)throw Error('Select an existing private text channel for application review.');
 if(Object.entries(cfg.channels??{}).some(([key,id])=>key!==name&&id===ch.id))throw Error('Choose a separate staff-only application review channel, not another managed channel.');
 const allowed=new Set([ctx.client.user.id,...ctx.env.ownerIds,...reviewerRoles.map(n=>cfg.roles?.[n]).filter(Boolean)]);
 if(ch.permissionsFor(ch.guild.roles.everyone)?.has(P.ViewChannel)!==false||ch.permissionOverwrites.cache.some(o=>o.allow.has(P.ViewChannel)&&!allowed.has(o.id)))throw Error('Application review channel must be private to authorized reviewers. Check its View Channel permissions.');
}
async function check(ctx,g,cfg,ch){
 validateReviewChannel(ctx,cfg,ch,g.id);
 const me=await g.members.fetchMe({force:true});
 if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.SendMessages|P.EmbedLinks|P.ReadMessageHistory))throw Error('Module Bot needs View Channel, Send Messages, Embed Links and Read Message History in the staff review channel.');
 return ch;
}
const fixMessage='The staff application review channel is missing or inaccessible. Ownership must run /application forum setup and select a private review_channel.';
export async function getPublicReviewChannel(ctx){
 const id=ctx.env.ids.public,g=ctx.client.guilds.cache.get(id),cfg=await getLayout(ctx.db,id);
 if(!g||!cfg?.channels?.[name])throw Error(fixMessage);
 let ch;try{ch=await g.channels.fetch(cfg.channels[name],{force:true});}catch(e){if(missingCodes.includes(Number(e.code)))throw Error(fixMessage);throw e;}
 if(!ch)throw Error(fixMessage);
 return check(ctx,g,cfg,ch);
}
// Only change the saved destination after an owner explicitly selects a channel or
// a unique exact-name private replacement is discoverable. Never route to the forum.
export async function configureReviewChannel(ctx,g,{selected=null}={}){
 let cfg=await getLayout(ctx.db,g.id);
 if(!cfg)throw Error('Run /module setup first.');
 let ch;
 if(selected){
  try{ch=await g.channels.fetch(selected,{force:true});}catch(e){if(missingCodes.includes(Number(e.code)))throw Error(fixMessage);throw e;}
  await check(ctx,g,cfg,ch);
 }else{
  if(cfg.channels?.[name])try{ch=await g.channels.fetch(cfg.channels[name],{force:true});}catch(e){if(!missingCodes.includes(Number(e.code)))throw e;}
  if(ch)await check(ctx,g,cfg,ch);
  else {
   const channels=await g.channels.fetch();
   const candidates=[...channels.values()].filter(c=>c?.name===name&&c.type===C.GuildText);
   const safe=[];
   for(const candidate of candidates)try{safe.push(await check(ctx,g,cfg,candidate));}catch{}
   if(safe.length!==1)throw Error(fixMessage);
   ch=safe[0];
  }
 }
 if(cfg.channels?.[name]!==ch.id){
  await tx(ctx.db,'module:application-queue',async c=>{
   cfg=await getLayout(c,g.id);
   if(!cfg)throw Error('Run /module setup first.');
   validateReviewChannel(ctx,cfg,ch,g.id);
   if(cfg.channels?.[name]===ch.id)return;
   cfg.channels={...cfg.channels,[name]:ch.id};
   await saveLayout(c,g.id,'public',cfg);
   // Re-deliver active records to the new review destination, without reposting historical decisions.
   await c.query("UPDATE mb_apps SET pub_message=NULL,pub_signature=NULL WHERE status IN ('submitted','queued','ready','accepted_pending_ack')");
  });
 }
 return ch;
}
