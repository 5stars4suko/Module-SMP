import {ChannelType as C,PermissionFlagsBits as P,EmbedBuilder} from 'discord.js';
import {row,rows,tx,getLayout,quiet,eph,requireOwner} from './core.mjs';
import {forms} from './policy.mjs';

export const defaultAcceptedMessage='🎉 Congratulations {member}! Your {type} application has been accepted. Welcome to Module SMP!';
export const announcementEligible=(kind,types)=>Object.hasOwn(forms,kind)&&(types==='all'||forms[kind].group===types);
export function acceptedPayload(app,template=defaultAcceptedMessage,privateInvites=[]){
 if(!Object.hasOwn(forms,app.kind)||!/^\d{16,22}$/.test(String(app.applicant)))throw Error('Invalid accepted application.');
 const member='<@'+app.applicant+'>',type=forms[app.kind].label;
 let content=String(template).replaceAll('{member}',member).replaceAll('{type}',type);
 if(!content.includes(member))content=member+' '+content;
 if(content.length>2000)throw Error('Acceptance announcement is too long after placeholders are replaced.');
 const payload={content,allowedMentions:{parse:[],users:[app.applicant],repliedUser:false},nonce:'mbacc-'+app.id,enforceNonce:true};
 // Publish only the submitted form fields, never review notes, interview data or unconsented older applications.
 if(app.public_consent===true&&app.answers&&typeof app.answers==='object'){
  const redact=value=>{
   let result=String(value??'—');
   for(const link of privateInvites){const suffix=String(link).replace(/^https?:\/\//i,'');if(suffix)result=result.replaceAll('https://'+suffix,'[private invite omitted]').replaceAll('http://'+suffix,'[private invite omitted]').replaceAll(suffix,'[private invite omitted]');}
   return result.slice(0,1024)||'—';
  };
  const e=new EmbedBuilder().setTitle('Accepted Application — '+type)
   .setColor(0x22c55e).setDescription('**Applicant:** '+member+'\n**Status:** Accepted after interview')
   .addFields(...forms[app.kind].fields.map(([key,label])=>({name:label,value:redact(app.answers[key])})))
   .setFooter({text:'Module SMP • Submitted application'});
  payload.embeds=[e];
 }
 return payload;
}
export async function initAcceptedAnnouncements(db){
 await db.query(`CREATE TABLE IF NOT EXISTS mb_accepted_config(guild text PRIMARY KEY,channel text NOT NULL,message text NOT NULL,types text NOT NULL DEFAULT 'smp');
 ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS public_consent boolean NOT NULL DEFAULT false;
 CREATE TABLE IF NOT EXISTS mb_accepted_jobs(app_id bigint PRIMARY KEY REFERENCES mb_apps(id),guild text NOT NULL,channel text NOT NULL,message text NOT NULL,status text NOT NULL DEFAULT 'pending',attempts int NOT NULL DEFAULT 0,next_at timestamptz NOT NULL DEFAULT now(),sent_message text);`);
}
export function addAcceptedCommands(command){
 return command
  .addSubcommand(s=>s.setName('accepted-channel').setDescription('Configure public acceptance announcements (ownership only)')
   .addChannelOption(o=>o.setName('channel').setDescription('Public channel for acceptance announcements').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true))
   .addStringOption(o=>o.setName('message').setDescription('Optional message; use {member} and {type} placeholders').setMaxLength(1400))
   .addStringOption(o=>o.setName('types').setDescription('Which accepted applications to announce (default SMP only)').addChoices({name:'SMP only',value:'smp'},{name:'Staff only',value:'staff'},{name:'Both',value:'all'})))
  .addSubcommand(s=>s.setName('accepted-disable').setDescription('Turn off public acceptance announcements (ownership only)'))
  .addSubcommand(s=>s.setName('publish-consent').setDescription('Allow your pending application answers to be posted publicly if accepted').addStringOption(o=>o.setName('confirm').setDescription('Type PUBLIC to consent to publishing your submitted answers if accepted').setRequired(true)));
}
async function publicChannel(ctx,g,id){
 const cfg=await getLayout(ctx.db,g.id);
 if(!cfg)throw Error('Run /module setup in the public server first.');
 const [ch,roles,me]=await Promise.all([g.channels.fetch(id,{force:true}),g.roles.fetch(),g.members.fetchMe({force:true})]);
 if(!ch||ch.guildId!==ctx.env.ids.public||![C.GuildText,C.GuildAnnouncement].includes(ch.type))throw Error('Select an existing public server text or announcement channel.');
 if(id===cfg.channels?.['application-review'])throw Error('Select a public channel, not the private review channel.');
 const community=roles.get(cfg.roles?.['Community Member']),everyone=roles.get(g.id);
 if(![community,everyone].some(r=>r&&ch.permissionsFor(r)?.has(P.ViewChannel)))throw Error('That channel is private. Select a channel visible to Community Member or @everyone.');
 if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.SendMessages|P.EmbedLinks))throw Error('Module Bot needs View Channel, Send Messages and Embed Links in that channel.');
 return ch;
}
export async function configureAccepted(ctx,i,sub){
 requireOwner(ctx.env,i);
 if(i.guildId!==ctx.env.ids.public)throw Error('Use this command in the public server.');
 await i.deferReply({flags:eph});
 if(sub==='accepted-disable'){
  await tx(ctx.db,'module:application-queue',async c=>{
   await c.query('DELETE FROM mb_accepted_config WHERE guild=$1',[i.guildId]);
   await c.query("UPDATE mb_accepted_jobs SET status='cancelled' WHERE guild=$1 AND status='pending'",[i.guildId]);
  });
  await i.editReply('Public acceptance announcements disabled. Private applicant DMs are unchanged.');return;
 }
 const ch=await publicChannel(ctx,i.guild,i.options.getChannel('channel',true).id);
 const message=i.options.getString('message')?.trim()||defaultAcceptedMessage;
 const types=i.options.getString('types')??'smp';
 if(!['smp','staff','all'].includes(types))throw Error('Invalid application type selection.');
 if(Object.values(ctx.env.invites).some(invite=>message.includes(invite)))throw Error('Keep private, staff and interview invites out of public announcements.');
 // Validate worst-case placeholder expansion before saving it.
 acceptedPayload({id:'1',applicant:'1234567890123456789012',kind:'partner'},message);
 await tx(ctx.db,'module:application-queue',async c=>{
  await c.query("UPDATE mb_accepted_jobs SET status='cancelled' WHERE guild=$1 AND status='pending'",[i.guildId]);
  await c.query('INSERT INTO mb_accepted_config(guild,channel,message,types) VALUES($1,$2,$3,$4) ON CONFLICT(guild) DO UPDATE SET channel=EXCLUDED.channel,message=EXCLUDED.message,types=EXCLUDED.types',[i.guildId,ch.id,message,types]);
 });
 await i.editReply({content:'Future '+(types==='all'?'SMP and staff':types==='staff'?'staff':'SMP')+' acceptance announcements will be posted in <#'+ch.id+'>. The member will be pinged after final interview acceptance. Applications with consent include their submitted questions and answers; interview notes and private invite links are excluded.',allowedMentions:quiet});
}
// Called within the same transaction that saves the final accepted decision.
export async function queueAccepted(db,env,app){
 const config=await row(db,'SELECT * FROM mb_accepted_config WHERE guild=$1',[env.ids.public]);
 if(!config||!announcementEligible(app.kind,config.types))return;
 await db.query('INSERT INTO mb_accepted_jobs(app_id,guild,channel,message) VALUES($1,$2,$3,$4) ON CONFLICT(app_id) DO NOTHING',[app.id,env.ids.public,config.channel,config.message]);
}
export async function deliverAccepted(ctx){
 const pending=await rows(ctx.db,"SELECT app_id FROM mb_accepted_jobs WHERE status='pending' AND attempts<10 AND next_at<=now() ORDER BY app_id LIMIT 10");
 for(const {app_id} of pending){
  // Serialize delivery with configuration changes, so disabled or redirected jobs are never sent afterward.
  await tx(ctx.db,'module:accepted-delivery:'+app_id,async c=>{
   const job=await row(c,"SELECT j.*,a.applicant,a.kind,a.answers,a.public_consent,a.status AS application_status FROM mb_accepted_jobs j JOIN mb_apps a ON a.id=j.app_id WHERE j.app_id=$1 AND j.status='pending' FOR UPDATE OF j",[app_id]);
   if(!job)return;
   const config=await row(c,'SELECT * FROM mb_accepted_config WHERE guild=$1',[ctx.env.ids.public]);
   if(!config||job.guild!==ctx.env.ids.public||config.channel!==job.channel||config.message!==job.message||!announcementEligible(job.kind,config.types)||!['accepted_pending_ack','accepted'].includes(job.application_status)){
    await c.query("UPDATE mb_accepted_jobs SET status='cancelled' WHERE app_id=$1",[app_id]);return;
   }
   try{
    const g=ctx.client.guilds.cache.get(job.guild);if(!g)throw Error('Public server unavailable.');
    const ch=await publicChannel(ctx,g,job.channel);
    const sent=await ch.send(acceptedPayload({id:job.app_id,applicant:job.applicant,kind:job.kind,answers:job.answers,public_consent:job.public_consent},job.message,Object.values(ctx.env.invites)));
    await c.query("UPDATE mb_accepted_jobs SET status='delivered',sent_message=$2 WHERE app_id=$1",[app_id,sent.id]);
   }catch(e){
    await c.query("UPDATE mb_accepted_jobs SET attempts=attempts+1,next_at=now()+interval '1 minute' WHERE app_id=$1",[app_id]);
    console.error('Public acceptance announcement pending for application '+app_id,e.message||e.code);
   }
  });
 }
}
