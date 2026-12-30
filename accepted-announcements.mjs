import {createHash} from 'node:crypto';
import {ChannelType as C,PermissionFlagsBits as P} from 'discord.js';
import {row,rows,tx,getLayout,quiet,eph,requireOwner} from './core.mjs';
import {forms} from './policy.mjs';

export const defaultAcceptedMessage='🎉 Welcome to Module SMP!';
export const WAVE_SIZE=10;
export const announcementEligible=(kind,types)=>Object.hasOwn(forms,kind)&&(types==='all'||forms[kind].group===types);
// Waves contain identities only, not application answers or embeds.
export function wavePayload(guild,wave,apps,template=defaultAcceptedMessage){
 const unique=new Set(apps.map(a=>a.applicant));
 if(apps.length!==WAVE_SIZE||unique.size!==WAVE_SIZE)throw Error('A wave requires exactly ten unique accepted members.');
 if(apps.some(a=>!/^\d{16,22}$/.test(String(a.applicant))))throw Error('Invalid accepted member ID.');
 // Older per-person message templates are not meaningful for a wave.
 let welcome=String(template??'').trim();
 if(!welcome||/\{(?:member|type)\}/.test(welcome))welcome=defaultAcceptedMessage;
 welcome=welcome.replaceAll('{wave}',String(wave)).replaceAll('{count}',String(apps.length));
 const names=apps.map(a=>{
  const ign=a.answers?.ign;
  const publicIgn=(a.public_consent||a.forum_thread)&&typeof ign==='string'&&/^[A-Za-z0-9_]{3,16}$/.test(ign)?' — `'+ign+'`':'';
  return '• <@'+a.applicant+'>'+publicIgn;
 });
 let content='**Wave '+wave+' accepted members:**\n'+names.join('\n')+'\n\n'+welcome;
 if(content.length>2000)content='**Wave '+wave+' accepted members:**\n'+names.join('\n')+'\n\n'+defaultAcceptedMessage;
 return {content,allowedMentions:{parse:[],users:[...unique],repliedUser:false},nonce:createHash('sha256').update('module-wave:'+guild+':'+wave).digest('hex').slice(0,24),enforceNonce:true};
}
export async function initAcceptedAnnouncements(db){
 await db.query(`CREATE TABLE IF NOT EXISTS mb_accepted_config(guild text PRIMARY KEY,channel text NOT NULL,message text NOT NULL,types text NOT NULL DEFAULT 'smp');
 ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS public_consent boolean NOT NULL DEFAULT false;
 CREATE TABLE IF NOT EXISTS mb_accepted_jobs(app_id bigint PRIMARY KEY REFERENCES mb_apps(id),guild text NOT NULL,channel text NOT NULL,message text NOT NULL,status text NOT NULL DEFAULT 'pending',attempts int NOT NULL DEFAULT 0,next_at timestamptz NOT NULL DEFAULT now(),sent_message text);
 CREATE TABLE IF NOT EXISTS mb_accepted_waves(guild text NOT NULL,wave_no bigint NOT NULL,app_ids bigint[] NOT NULL,status text NOT NULL DEFAULT 'pending',attempts int NOT NULL DEFAULT 0,next_at timestamptz NOT NULL DEFAULT now(),sent_message text,channel text,PRIMARY KEY(guild,wave_no));
 ALTER TABLE mb_accepted_jobs ADD COLUMN IF NOT EXISTS wave_no bigint;`);
}
export function addAcceptedCommands(command){
 return command
  .addSubcommand(s=>s.setName('accepted-channel').setDescription('Configure public acceptance announcements (ownership only)')
   .addChannelOption(o=>o.setName('channel').setDescription('Public channel for acceptance announcements').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true))
   .addStringOption(o=>o.setName('message').setDescription('Optional welcome line; supports {wave} and {count}').setMaxLength(1000))
   .addStringOption(o=>o.setName('types').setDescription('Which accepted applications to announce (default SMP only)').addChoices({name:'SMP only',value:'smp'},{name:'Staff only',value:'staff'},{name:'Both',value:'all'})))
  .addSubcommand(s=>s.setName('wave-status').setDescription('Show pending accepted members and the next wave number (ownership only)'))
  .addSubcommand(s=>s.setName('accepted-disable').setDescription('Turn off public acceptance announcements (ownership only)'))
  .addSubcommand(s=>s.setName('publish-consent').setDescription('Allow your Minecraft username to be listed if accepted').addStringOption(o=>o.setName('confirm').setDescription('Type PUBLIC to allow your Minecraft username in a public wave').setRequired(true)));
}
async function publicChannel(ctx,g,id){
 const cfg=await getLayout(ctx.db,g.id);
 if(!cfg)throw Error('Run /module setup in the public server first.');
 const [ch,roles,me]=await Promise.all([g.channels.fetch(id,{force:true}),g.roles.fetch(),g.members.fetchMe({force:true})]);
 if(!ch||ch.guildId!==ctx.env.ids.public||![C.GuildText,C.GuildAnnouncement].includes(ch.type))throw Error('Select an existing public server text or announcement channel.');
 if(id===cfg.channels?.['application-review'])throw Error('Select a public channel, not the private review channel.');
 const community=roles.get(cfg.roles?.['Community Member']),everyone=roles.get(g.id);
 if(![community,everyone].some(r=>r&&ch.permissionsFor(r)?.has(P.ViewChannel)))throw Error('That channel is private. Select a channel visible to Community Member or @everyone.');
 if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.SendMessages))throw Error('Module Bot needs View Channel and Send Messages in that channel.');
 return ch;
}
export async function configureAccepted(ctx,i,sub){
 requireOwner(ctx.env,i);
 if(i.guildId!==ctx.env.ids.public)throw Error('Use this command in the public server.');
 await i.deferReply({flags:eph});
 if(sub==='wave-status'){
  const cfg=await row(ctx.db,'SELECT * FROM mb_accepted_config WHERE guild=$1',[i.guildId]);
  const pending=await row(ctx.db,"SELECT count(DISTINCT a.applicant)::int AS n FROM mb_accepted_jobs j JOIN mb_apps a ON a.id=j.app_id WHERE j.guild=$1 AND j.status IN ('pending','batched') AND a.status IN ('accepted_pending_ack','accepted') AND ($2='all' OR ($2='smp' AND a.kind IN ('video','streamer')) OR ($2='staff' AND a.kind IN ('helper','partner')))",[i.guildId,cfg?.types??'all']);
  const wave=await row(ctx.db,"SELECT COALESCE(max(wave_no) FILTER (WHERE status='delivered'),0)+1 AS next FROM mb_accepted_waves WHERE guild=$1",[i.guildId]);
  await i.editReply({content:'**Wave '+wave.next+'** — '+pending.n+' accepted member(s) waiting. Ten unique members are required per wave. '+(cfg?'Announcements enabled in <#'+cfg.channel+'>.':'Announcements paused.'),allowedMentions:quiet});return;
 }
 if(sub==='accepted-disable'){
  await tx(ctx.db,'module:application-queue',async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['module:accepted-wave:'+i.guildId]);
   await c.query('DELETE FROM mb_accepted_config WHERE guild=$1',[i.guildId]);
  });
  await i.editReply('Public waves paused. Previously queued members are retained; private acceptance DMs are unchanged.');return;
 }
 const ch=await publicChannel(ctx,i.guild,i.options.getChannel('channel',true).id);
 const message=i.options.getString('message')?.trim()||defaultAcceptedMessage;
 const types=i.options.getString('types')??'smp';
 if(!['smp','staff','all'].includes(types))throw Error('Invalid application type selection.');
 if(Object.values(ctx.env.invites).some(invite=>message.includes(invite)))throw Error('Keep private, staff and interview invites out of public announcements.');
 // Validate a ten-member wave with maximum-size usernames.
 wavePayload(i.guildId,9999999999,Array.from({length:10},(_,n)=>({applicant:'12345678901234567890'+String(n),public_consent:true,answers:{ign:'abcdefghijklmnop'}})),message);
 await tx(ctx.db,'module:application-queue',async c=>{
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['module:accepted-wave:'+i.guildId]);
  await c.query('INSERT INTO mb_accepted_config(guild,channel,message,types) VALUES($1,$2,$3,$4) ON CONFLICT(guild) DO UPDATE SET channel=EXCLUDED.channel,message=EXCLUDED.message,types=EXCLUDED.types',[i.guildId,ch.id,message,types]);
 });
 await i.editReply({content:'Future '+(types==='all'?'SMP and staff':types==='staff'?'staff':'SMP')+' acceptance waves will be posted in <#'+ch.id+'> after ten unique members are accepted. Each wave is a plain message with names only. Pending members and wave numbering are retained.',allowedMentions:quiet});
}
// Called within the same transaction that saves the final accepted decision.
export async function queueAccepted(db,env,app){
 const config=await row(db,'SELECT * FROM mb_accepted_config WHERE guild=$1',[env.ids.public]);
 if(!config||!announcementEligible(app.kind,config.types))return;
 await db.query('INSERT INTO mb_accepted_jobs(app_id,guild,channel,message) VALUES($1,$2,$3,$4) ON CONFLICT(app_id) DO NOTHING',[app.id,env.ids.public,config.channel,config.message]);
}
export async function deliverAccepted(ctx){
 const guild=ctx.env.ids.public,lock='module:accepted-wave:'+guild;
 // Reserve a durable batch before making a Discord request. Preserve the same wave number on retries.
 const reserved=await tx(ctx.db,lock,async c=>{
  const cfg=await row(c,'SELECT * FROM mb_accepted_config WHERE guild=$1',[guild]);if(!cfg)return null;
  const active=await row(c,"SELECT * FROM mb_accepted_waves WHERE guild=$1 AND status='pending' ORDER BY wave_no LIMIT 1",[guild]);
  if(active)return active;
  const pending=await rows(c,`SELECT * FROM (
    SELECT DISTINCT ON (a.applicant) j.app_id,a.applicant,a.final_at
    FROM mb_accepted_jobs j JOIN mb_apps a ON a.id=j.app_id
    WHERE j.guild=$1 AND j.status='pending' AND a.status IN ('accepted_pending_ack','accepted')
    AND ($2='all' OR ($2='smp' AND a.kind IN ('video','streamer')) OR ($2='staff' AND a.kind IN ('helper','partner')))
    ORDER BY a.applicant,a.final_at NULLS LAST,j.app_id
   ) AS unique_members ORDER BY final_at NULLS LAST,app_id LIMIT 10`,[guild,cfg.types]);
  if(pending.length<WAVE_SIZE)return null;
  const next=await row(c,'SELECT COALESCE(max(wave_no),0)+1 AS n FROM mb_accepted_waves WHERE guild=$1',[guild]);
  const ids=pending.map(a=>a.app_id);
  const wave=await row(c,'INSERT INTO mb_accepted_waves(guild,wave_no,app_ids) VALUES($1,$2,$3::bigint[]) RETURNING *',[guild,next.n,ids]);
  await c.query("UPDATE mb_accepted_jobs SET status='batched',wave_no=$2 WHERE app_id=ANY($1::bigint[])",[ids,next.n]);
  return wave;
 });
 if(!reserved||new Date(reserved.next_at)>new Date())return;
 await tx(ctx.db,lock,async c=>{
  const wave=await row(c,"SELECT * FROM mb_accepted_waves WHERE guild=$1 AND wave_no=$2 AND status='pending' AND next_at<=now() FOR UPDATE",[guild,reserved.wave_no]);
  const cfg=await row(c,'SELECT * FROM mb_accepted_config WHERE guild=$1',[guild]);if(!wave||!cfg)return;
  const apps=await rows(c,`SELECT a.applicant,a.answers,a.public_consent,a.forum_thread,a.kind FROM unnest($1::bigint[]) WITH ORDINALITY AS chosen(app_id,ord)
   JOIN mb_apps a ON a.id=chosen.app_id WHERE a.status IN ('accepted_pending_ack','accepted') ORDER BY chosen.ord`,[wave.app_ids]);
  try{
   const g=ctx.client.guilds.cache.get(guild);if(!g)throw Error('Public server unavailable.');
   const ch=await publicChannel(ctx,g,cfg.channel);
   const sent=await ch.send(wavePayload(guild,wave.wave_no,apps,cfg.message));
   await c.query("UPDATE mb_accepted_waves SET status='delivered',sent_message=$3,channel=$4 WHERE guild=$1 AND wave_no=$2",[guild,wave.wave_no,sent.id,ch.id]);
   await c.query("UPDATE mb_accepted_jobs SET status='delivered',sent_message=$2,channel=$3 WHERE app_id=ANY($1::bigint[])",[wave.app_ids,sent.id,ch.id]);
   // A person with multiple accepted applications counts once in this wave.
   await c.query("UPDATE mb_accepted_jobs j SET status='cancelled' FROM mb_apps a WHERE j.app_id=a.id AND j.guild=$1 AND j.status='pending' AND a.applicant=ANY($2::text[])",[guild,apps.map(a=>a.applicant)]);
  }catch(e){
   await c.query("UPDATE mb_accepted_waves SET attempts=attempts+1,next_at=now()+interval '1 minute' WHERE guild=$1 AND wave_no=$2",[guild,wave.wave_no]);
   console.error('Public acceptance wave '+wave.wave_no+' pending',e.message||e.code);
  }
 });
}
