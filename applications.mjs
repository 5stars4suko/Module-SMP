import {getPublicReviewChannel} from './application-review-channel.mjs';
import {forumReviewFields} from './forum-ai.mjs';
import {initApplicationForum,addForumCommands,handleForumCommand,forumStatusWorker,forumConfig} from './application-forum.mjs';
import {initAcceptedAnnouncements,addAcceptedCommands,configureAccepted,queueAccepted,deliverAccepted} from './accepted-announcements.mjs';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,ModalBuilder,TextInputBuilder,TextInputStyle,SlashCommandBuilder,PermissionFlagsBits as P} from 'discord.js';
import {forms,formValid,questions,helperQuestions,partnerQuestions} from './policy.mjs';
import {row,rows,tx,embed,quiet,eph,authorization,channelFor,getLayout,saveLayout,guildType,isOwner,requireOwner,enqueueSync,syncMember,syncAll} from './core.mjs';
const btn=(id,label,style=ButtonStyle.Primary)=>new ButtonBuilder().setCustomId('mb:'+id).setLabel(label).setStyle(style);
const ar=(...c)=>new ActionRowBuilder().addComponents(...c);
const app=(db,id)=>row(db,'SELECT * FROM mb_apps WHERE id::text=$1',[String(id)]);
const head=(db)=>row(db,"SELECT * FROM mb_apps WHERE status IN ('queued','ready') ORDER BY queued_at,id LIMIT 1");
const label=a=>forms[a.kind]?.label??a.kind;
const credit=(db,actor,metric,source)=>db.query('INSERT INTO mb_events(actor,metric,amount,source) VALUES($1,$2,1,$3) ON CONFLICT(source) DO NOTHING',[actor,metric,source]);
const notice=(db,id,kind)=>db.query('INSERT INTO mb_notices(app_id,kind) VALUES($1,$2) ON CONFLICT(app_id,kind) DO UPDATE SET delivered=false,attempts=0,next_at=now()',[id,kind]);
export async function initApplications(db){await db.query(`CREATE TABLE IF NOT EXISTS mb_notices(id bigserial PRIMARY KEY,app_id bigint NOT NULL,kind text NOT NULL,delivered boolean NOT NULL DEFAULT false,attempts int NOT NULL DEFAULT 0,next_at timestamptz DEFAULT now(),UNIQUE(app_id,kind)); ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS pub_signature text; ALTER TABLE mb_apps ADD COLUMN IF NOT EXISTS interview_signature text;`);await initAcceptedAnnouncements(db);await initApplicationForum(db);}
export function appCommands(){
 return [
  addForumCommands(addAcceptedCommands(new SlashCommandBuilder().setName('application').setDescription('Check or manage Module applications')
   .addSubcommand(s=>s.setName('status').setDescription('View your latest application privately'))
   .addSubcommand(s=>s.setName('acknowledge').setDescription('Acknowledge rules after passing your interview'))
   .addSubcommand(s=>s.setName('open').setDescription('Open new public applications (ownership)'))
   .addSubcommand(s=>s.setName('close').setDescription('Close new public applications (ownership)')))),
  new SlashCommandBuilder().setName('interview').setDescription('Manage the ordered voice interview queue').setDMPermission(false)
   .addSubcommand(s=>s.setName('queue').setDescription('Show the next approved applicants (staff)'))
   .addSubcommand(s=>s.setName('move').setDescription('Move the ready applicant from waiting to the current interview'))
   .addSubcommand(s=>s.setName('release').setDescription('Release ready applicant without losing their queue position'))
   .addSubcommand(s=>s.setName('questions').setDescription('View the question guide for the current voice interview'))
 ];
}
function formModal(kind,userId){
 const f=forms[kind];return new ModalBuilder().setTitle(f.label+' Application').setCustomId('mb:submit:'+kind+(userId?':'+userId:'')).addComponents(...f.fields.map(([key,label,placeholder],n)=>ar(new TextInputBuilder().setCustomId(key).setLabel(label).setPlaceholder(placeholder).setRequired(true).setStyle(n>=3||f.group==='staff'?TextInputStyle.Paragraph:TextInputStyle.Short).setMaxLength(key==='ign'?16:n>=3||f.group==='staff'?700:400))));
}
function recordPayload(a,stage,isHead=false){
 const f=forms[a.kind],done=['denied','accepted_pending_ack','accepted'].includes(a.status);
 const description='**Applicant:** <@'+a.applicant+'> (ID: '+a.applicant+')'+(a.forum_thread?'\n**Forum post:** <#'+a.forum_thread+'>':'')+'\n**Type:** '+label(a)+'\n**Status:** '+a.status+(a.queued_at?'\n**Queue time:** <t:'+Math.floor(new Date(a.queued_at).getTime()/1000)+':F>':'')+(a.reviewer?'\n**Initial reviewer:** <@'+a.reviewer+'>':'')+(a.ready_by?'\n**Called by:** <@'+a.ready_by+'>':'')+(a.final_by?'\n**Final reviewer:** <@'+a.final_by+'>':'');
 const e=embed('Application #'+a.id+' — '+label(a),description,done?(a.status==='denied'?0xdc2626:0x22c55e):0x9466ed);
 e.addFields(...(a.answers?.forum_version===2?forumReviewFields(a):f.fields.map(([key,label])=>({name:label,value:String(a.answers[key]??'—').slice(0,1024)}))));
 if(a.reason)e.addFields({name:'Denial reason',value:a.reason.slice(0,1024)});
 let buttons=[];
 if(stage==='public'&&a.status==='submitted')buttons=[btn('review:interview:'+a.id,'Interview',ButtonStyle.Success),btn('review:deny:'+a.id,'Deny',ButtonStyle.Danger)];
 if(stage==='interview'&&!done&&['queued','ready'].includes(a.status))buttons=[btn('final:accept:'+a.id,'Accept',ButtonStyle.Success).setDisabled(!isHead||a.status!=='ready'),btn('final:deny:'+a.id,'Deny',ButtonStyle.Danger).setDisabled(!isHead),btn('final:ready:'+a.id,'Ready for Interview').setDisabled(!isHead||a.status!=='queued')];
 return {embeds:[e],components:buttons.length?[ar(...buttons)]:[],allowedMentions:quiet};
}
async function isRecord(i,ctx,a,stage){
 const type=stage==='review'?'public':'interview',cfg=await getLayout(ctx.db,ctx.env.ids[type]),channel=cfg?.channels?.[type==='public'?'application-review':'application-records'];
 if(i.guildId!==ctx.env.ids[type]||i.channelId!==channel||!(await authorization(ctx,i,a.kind))||i.user.id===a.applicant)throw Error('Only authorized reviewers in the configured review channel can act.');
 if(i.isButton()&&i.message.id!==(type==='public'?a.pub_message:a.interview_message))throw Error('This is not the active application record.');
}
function deniedModal(stage,id){return new ModalBuilder().setTitle('Deny Application #'+id).setCustomId('mb:denial:'+stage+':'+id).addComponents(ar(new TextInputBuilder().setCustomId('reason').setLabel('Reason for denial').setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(5).setMaxLength(1000)));}
async function review(ctx,i,stage,action,id,reason){
 if(!(stage==="review"?["interview","deny"]:stage==="final"?["ready","accept","deny"]:[]).includes(action))throw Error("Invalid review action.");
 const a=await app(ctx.db,id);if(!a)throw Error('Application not found.');
 await isRecord(i,ctx,a,stage);
 if(action==='deny'&&reason===undefined)return i.showModal(deniedModal(stage,id));
 await i.deferReply({flags:eph});
 if(stage==='review'&&action==='interview')await channelFor(ctx,'interview','application-records');
 const result=await tx(ctx.db,'module:application-queue',async c=>{
  const current=await app(c,id);
  if(stage==='review'){
   if(current.status!=='submitted')throw Error('Initial review was already completed.');
   if(action==='interview'){
    await c.query("UPDATE mb_apps SET status='queued',queued_at=now(),reviewer=$2,reviewed_at=now() WHERE id=$1",[id,i.user.id]);
    await notice(c,id,'interview');await enqueueSync(c,a.applicant);
   }else{
    if(!reason||reason.trim().length<5||reason.length>1000)throw Error('A denial reason is required.');
    await c.query("UPDATE mb_apps SET status='denied',reviewer=$2,reviewed_at=now(),reason=$3,final_by=$2,final_at=now() WHERE id=$1",[id,i.user.id,reason.trim()]);await notice(c,id,'denied');
   }
   await credit(c,i.user.id,'reviews','review:'+id);
   return 'Initial decision saved.';
  }
  const first=await head(c);
  if(!first||String(first.id)!==String(id))throw Error('Handle the oldest approved applicant first.');
  if(action==='ready'){
   if(current.status!=='queued')throw Error('This applicant is already ready.');
   await c.query("UPDATE mb_apps SET status='ready',ready_by=$2,ready_at=now() WHERE id=$1",[id,i.user.id]);await notice(c,id,'ready');await enqueueSync(c,a.applicant);return 'Applicant called. The ready DM will be delivered.';
  }
  if(action==='accept'&&current.status!=='ready')throw Error('Call the applicant for their interview first.');
  if(!['ready','queued'].includes(current.status))throw Error('Application already decided.');
  if(action==='deny'&&(!reason||reason.trim().length<5||reason.length>1000))throw Error('A denial reason is required.');
  if(action==='accept'){await c.query("UPDATE mb_apps SET status='accepted_pending_ack',final_by=$2,final_at=now() WHERE id=$1",[id,i.user.id]);await queueAccepted(c,ctx.env,current);}
  else await c.query("UPDATE mb_apps SET status='denied',final_by=$2,final_at=now(),reason=$3 WHERE id=$1",[id,i.user.id,reason.trim()]);
  if(current.status==='ready'){
   // Credit the assigned interviewer; closing actor remains in the audit record.
   await credit(c,current.ready_by??i.user.id,'interviews','interview:'+id);
   if(forms[current.kind].group==='staff')await credit(c,current.ready_by??i.user.id,'staff_interviews','staff-interview:'+id);
  }
  await notice(c,id,action==='accept'?'accepted':'denied');await enqueueSync(c,a.applicant);return 'Final decision recorded. The applicant will receive a private DM.';
 });
 if(stage==='final'&&['accept','deny'].includes(action))await clearVoice(ctx,a.applicant).catch(e=>console.error('Interview voice cleanup',e.code||'error'));
 await i.editReply({content:result,allowedMentions:quiet});
}
async function acknowledge(ctx,i,id){
 await i.deferReply({flags:eph});
 const a=await tx(ctx.db,'module:application-queue',async c=>{
  const a=await app(c,id);if(!a||a.applicant!==i.user.id||!['accepted_pending_ack','accepted'].includes(a.status))throw Error('No accepted application to acknowledge.');
  if(a.status==='accepted')return a;
  if(forms[a.kind].group==='smp')await c.query('INSERT INTO mb_access(user_id,smp) VALUES($1,true) ON CONFLICT(user_id) DO UPDATE SET smp=true',[a.applicant]);
  else if(!await row(c,'SELECT 1 FROM mb_staff WHERE user_id=$1 AND active=true',[a.applicant]))await c.query('INSERT INTO mb_staff(user_id,rank,active,rank_since,strikes,streak) VALUES($1,$2,true,now(),0,0) ON CONFLICT(user_id) DO UPDATE SET rank=EXCLUDED.rank,active=true,rank_since=now(),strikes=0,streak=0',[a.applicant,forms[a.kind].role]);
  await c.query("UPDATE mb_apps SET status='accepted',ack_at=now() WHERE id=$1",[id]);await enqueueSync(c,a.applicant);return a;
 });
 const invite=ctx.env.invites[forms[a.kind].group==='smp'?'private':'staff'];
 await i.editReply({content:'Rules acknowledged. Your authorized roles will synchronize on the connected servers. Join: '+invite,allowedMentions:quiet});
}
export async function clearVoice(ctx,user){
 const current=await channelFor(ctx,'interview','Current Interview'),waiting=await channelFor(ctx,'interview','Interview Waiting Room');
 const m=await current.guild.members.fetch(user).catch(()=>null);
 if(m?.voice.channelId===current.id)await m.voice.setChannel(waiting,'Interview completed or released').catch(()=>{});
 if(current.permissionOverwrites.cache.has(user))await current.permissionOverwrites.delete(user,'Interview slot closed');
}
async function handleInterviewCommand(ctx,i){
 if(i.guildId!==ctx.env.ids.interview)throw Error('Use this command in the interview server.');
 await i.deferReply({flags:eph});
 const a=await head(ctx.db);if(!a)throw Error('The interview queue is empty.');
 if(!await authorization(ctx,i,a.kind))throw Error('Only authorized interview reviewers may use this command.');
 const sub=i.options.getSubcommand();
 if(sub==='queue'){
  const list=await rows(ctx.db,"SELECT id,kind,status,queued_at FROM mb_apps WHERE status IN ('queued','ready') ORDER BY queued_at,id LIMIT 15");
  return i.editReply({content:list.map((a,n)=>(n+1)+'. #'+a.id+' — '+label(a)+' — '+a.status).join('\n'),allowedMentions:quiet});
 }
 if(sub==='questions'){
  const q=forms[a.kind].group==='smp'?questions:a.kind==='helper'?helperQuestions:partnerQuestions;
  return i.editReply({embeds:[embed(label(a)+' voice interview questions',q.map((s,n)=>(n+1)+'. '+s).join('\n'))],allowedMentions:quiet});
 }
 if(a.status!=='ready')throw Error('Call the next applicant with Ready for Interview first.');
 if(sub==='release'){
  await tx(ctx.db,'module:application-queue',async c=>{const current=await head(c);if(current?.id!==a.id||current.status!=='ready')throw Error('Queue changed.');await c.query("UPDATE mb_apps SET status='queued',ready_by=NULL,ready_at=NULL WHERE id=$1",[a.id]);});
  await clearVoice(ctx,a.applicant).catch(e=>console.error('Voice release',e.code||'error'));
  return i.editReply('Interview released. Applicant keeps their original queue position.');
 }
 const waiting=await channelFor(ctx,'interview','Interview Waiting Room'),current=await channelFor(ctx,'interview','Current Interview');
 const candidate=await i.guild.members.fetch(a.applicant);
 if(candidate.voice.channelId!==waiting.id)throw Error('The applicant must be in the waiting room.');
 if(current.members.size>=2)throw Error('Current Interview is full.');
 if(current.members.some(m=>m.id!==i.user.id))throw Error('Only the current interviewer should be in Current Interview.');
 // Explicit, temporary member overwrite: only the ready applicant can enter.
 await current.permissionOverwrites.edit(candidate,{ViewChannel:true,Connect:true,Speak:true,Stream:true,UseVAD:true,UseSoundboard:false,UseExternalSounds:false},{reason:'Ready applicant interview access'});
 try{await candidate.voice.setChannel(current,'Module Bot interview queue');}catch(e){await current.permissionOverwrites.delete(candidate).catch(()=>{});throw e;}
 await i.editReply('Applicant moved into Current Interview.');
}
export async function handleApplications(ctx,i){
 if(i.isChatInputCommand()&&i.commandName==='interview'){await handleInterviewCommand(ctx,i);return true;}
 if(i.isChatInputCommand()&&i.commandName==='application'){
  const sub=i.options.getSubcommand();
  if(i.options.getSubcommandGroup(false)==='forum'){await handleForumCommand(ctx,i);return true;}
  if(['accepted-channel','accepted-disable','wave-status'].includes(sub)){await configureAccepted(ctx,i,sub);return true;}
  if(sub==='publish-consent'){
   if(i.guildId!==ctx.env.ids.public)throw Error('Use this command in the public server.');
   if(i.options.getString('confirm',true)!=='PUBLIC')throw Error('Type PUBLIC to allow your Minecraft username to be listed if accepted.');
   await i.deferReply({flags:eph});
   const updated=await tx(ctx.db,'module:application-queue',async c=>row(c,"UPDATE mb_apps SET public_consent=true WHERE applicant=$1 AND status IN ('submitted','queued','ready') RETURNING id",[i.user.id]));
   if(!updated)throw Error('No pending application to consent for.');
   await i.editReply('Publication consent saved. If accepted and configured for announcements, your Discord name may be listed in a public acceptance wave. Your interview and private invite remain private.');
   return true;
  }
  if(['open','close'].includes(sub)){
   requireOwner(ctx.env,i);if(i.guildId!==ctx.env.ids.public)throw Error('Use this in the public server.');
   await i.deferReply({flags:eph});const cfg=await getLayout(ctx.db,i.guildId);if(!cfg)throw Error('Run /module setup first.');
   cfg.applicationsOpen=sub==='open';await saveLayout(ctx.db,i.guildId,'public',cfg);
   const ch=await channelFor(ctx,'public','application-status'),m=await ch.messages.fetch(cfg.messages.status);
   await m.edit({embeds:[embed('Application status',cfg.applicationsOpen?'Applications are open. Visit #apply.':'Applications are closed. Existing reviews continue.')],allowedMentions:quiet});
   await i.editReply('Applications '+sub+' saved.');return true;
  }
  const a=await row(ctx.db,'SELECT * FROM mb_apps WHERE applicant=$1 ORDER BY id DESC LIMIT 1',[i.user.id]);
  if(!a)throw Error('No application found.');
  if(sub==='acknowledge'){
   const pending=await row(ctx.db,"SELECT id FROM mb_apps WHERE applicant=$1 AND status='accepted_pending_ack' ORDER BY id DESC LIMIT 1",[i.user.id]);
   if(!pending)throw Error('No application awaiting rules acknowledgment.');await acknowledge(ctx,i,pending.id);return true;
  }
  let body='Application #'+a.id+' — '+label(a)+' — '+a.status+(a.reason?'\nReason: '+a.reason:'');
  if(['queued','ready'].includes(a.status))body+='\nInterview server: '+ctx.env.invites.interview;
  if(['accepted_pending_ack','accepted'].includes(a.status))body+='\nFinal server: '+ctx.env.invites[forms[a.kind].group==='smp'?'private':'staff']+(a.status==='accepted_pending_ack'?'\nRead the rules, then run /application acknowledge.':'');
  await i.reply({content:body,flags:eph,allowedMentions:quiet});return true;
 }
 if(!(i.isButton()||i.isModalSubmit())||!i.customId?.startsWith('mb:'))return false;
 const [,verb,x,y,z]=i.customId.split(':');
 if(verb==='ack'){await acknowledge(ctx,i,x);return true;}
 if(verb==='access'){
  if(!i.guildId)throw Error('Use this inside the server.');
  await i.deferReply({flags:eph});await syncMember(ctx,i.guild,i.user.id);await i.editReply('Access checked against your verified application and staff records.');return true;
 }
 if(['form','form-consent','submit'].includes(verb)){
  if(i.guildId!==ctx.env.ids.public||!Object.hasOwn(forms,x))throw Error('Only Video, Streamer, Helper and Partner Manager applications are accepted.');
  if(forms[x].group==='smp'){const cfg=await forumConfig(ctx.db,i.guildId);throw Error(cfg?'SMP applications now use the application forum <#'+cfg.channel+'>.':'The SMP application forum has not been configured yet.');}
  const cfg=await getLayout(ctx.db,i.guildId);if(!cfg||cfg.applicationsOpen===false||i.channelId!==(cfg.staffPanelChannel??cfg.channels.apply))throw Error('Applications are closed or this is not the application channel.');
  if(verb==='form'&&i.isButton()){
   if(i.message.id!==(forms[x].group==='smp'?cfg.messages['apply-smp']:cfg.messages['apply-staff']))throw Error('Use the current application panel.');
   await i.reply({content:'**Application publication notice:** If you pass your interview and public acceptance announcements are enabled for this application type, your Discord name may be listed in a public acceptance wave. Do not include private contact information, passwords, private invite links, or other sensitive details. Interview records and private invites are not published. Continue only if you agree.',components:[ar(btn('form-consent:'+x+':'+i.user.id,'I agree — open application',ButtonStyle.Success))],flags:eph,allowedMentions:quiet});return true;
  }
  if(verb==='form-consent'&&i.isButton()){
   if(y!==i.user.id||i.message.author.id!==ctx.client.user.id)throw Error('This publication consent prompt belongs to another applicant.');
   await i.showModal(formModal(x,i.user.id));return true;
  }
  if(verb!=='submit'||!i.isModalSubmit())throw Error('Invalid action.');
  if(y&&y!==i.user.id)throw Error('This application form belongs to another applicant.');
  const publicConsent=y===i.user.id;
  await i.deferReply({flags:eph});
  await getPublicReviewChannel(ctx);
  const answers=Object.fromEntries(forms[x].fields.map(([key])=>[key,i.fields.getTextInputValue(key).trim()]));formValid(x,answers);
  const a=await tx(ctx.db,'module:application-queue',async c=>{
   const latest=await getLayout(c,ctx.env.ids.public);if(latest?.applicationsOpen===false)throw Error('Applications are closed.');
   if(forms[x].group==='smp'&&(await row(c,'SELECT smp FROM mb_access WHERE user_id=$1',[i.user.id]))?.smp)throw Error('You are already an SMP member.');
   if(forms[x].group==='staff'&&await row(c,'SELECT 1 FROM mb_staff WHERE user_id=$1 AND active=true',[i.user.id]))throw Error('You already have an active staff position.');
   if(await row(c,"SELECT 1 FROM mb_apps WHERE applicant=$1 AND status IN ('submitted','queued','ready','accepted_pending_ack')",[i.user.id]))throw Error('You already have an active application.');
   const recent=await row(c,"SELECT 1 FROM mb_apps WHERE applicant=$1 AND created>now()-interval '10 minutes'",[i.user.id]);if(recent)throw Error('Please wait ten minutes between applications.');
   return row(c,'INSERT INTO mb_apps(applicant,kind,answers,public_consent) VALUES($1,$2,$3,$4) RETURNING id',[i.user.id,x,answers,publicConsent]);
  });
  await i.editReply('Application #'+a.id+' submitted. Staff will review it privately; if accepted, your name may be announced in an acceptance wave.');return true;
 }
 if(['review','final'].includes(verb)&&i.isButton()){await review(ctx,i,verb,x,y);return true;}
 if(verb==='denial'&&i.isModalSubmit()){await review(ctx,i,x,'deny',y,i.fields.getTextInputValue('reason'));return true;}
 return false;
}
function dmPayload(ctx,a,kind){
 if(kind==='interview')return {embeds:[embed('Application Approved!','Your Module SMP application passed initial review. Join our interview server to continue: '+ctx.env.invites.interview)]};
 if(kind==='ready')return {embeds:[embed('Your Interview Is Ready!','Join the Interview Waiting Room VC and wait for staff to move you into Current Interview. '+ctx.env.invites.interview)]};
 if(kind==='denied')return {embeds:[embed('Application Denied','Unfortunately your Module SMP application was denied.\n\n**Reason:** '+(a.reason??'Contact staff for details.')+'\n\nThank you for your interest.')]};
 const group=forms[a.kind].group,title=group==='smp'?'Welcome to Module SMP!':'Staff Application Accepted — '+forms[a.kind].role;
 return {embeds:[embed(title,'You passed your interview! Read and acknowledge the Module SMP rules, then join the '+(group==='smp'?'private SMP':'staff')+' server: '+ctx.env.invites[group==='smp'?'private':'staff'])],components:a.status==='accepted_pending_ack'?[ar(btn('ack:'+a.id,'I acknowledge the rules',ButtonStyle.Success))]:[]};
}
let busy=false;
export async function applicationWorker(ctx){
 if(busy||!ctx.client.isReady())return;busy=true;
 try{
  const first=await head(ctx.db);
  // Recover a stale temporary interview overwrite if a prior final decision was saved before voice cleanup.
  try{
   const voice=await channelFor(ctx,'interview','Current Interview');
   for(const o of voice.permissionOverwrites.cache.values()){
    if(o.type!==1||o.id===ctx.client.user.id||isOwner(ctx.env,o.id)||(first?.status==='ready'&&first.applicant===o.id))continue;
    if(await row(ctx.db,"SELECT 1 FROM mb_apps WHERE applicant=$1 AND queued_at IS NOT NULL LIMIT 1",[o.id]))await clearVoice(ctx,o.id);
   }
  }catch(e){console.error('Interview voice cleanup',e.code||e.message);}
  const pub=await rows(ctx.db,"SELECT * FROM mb_apps WHERE pub_message IS NULL OR pub_signature IS DISTINCT FROM (status||':'||coalesce(reason,'')) ORDER BY id LIMIT 30");
  for(const a of pub){try{await updateRecord(ctx,a,'public',first);}catch(e){console.error('Public record delivery',e.code||e.message);break;}}
  const queue=await rows(ctx.db,"SELECT * FROM mb_apps WHERE queued_at IS NOT NULL AND (interview_message IS NULL OR interview_signature IS DISTINCT FROM (status||':'||coalesce(reason,'')||':'||CASE WHEN id::text=$1 THEN 'head' ELSE 'tail' END)) ORDER BY queued_at,id LIMIT 30",[first?String(first.id):'']);
  for(const a of queue){try{await updateRecord(ctx,a,'interview',first);}catch(e){console.error('Interview record delivery',e.code||e.message);break;}}
  const notices=await rows(ctx.db,"SELECT * FROM mb_notices WHERE delivered=false AND attempts<3 AND next_at<=now() ORDER BY id LIMIT 20");
  for(const n of notices){
   const a=await app(ctx.db,n.app_id);if(!a)continue;
   // Superseded prompts must not send after the decision has changed.
   const valid=n.kind==='ready'?a.status==='ready':n.kind==='interview'?['queued','ready'].includes(a.status):n.kind==='denied'?a.status==='denied':['accepted_pending_ack','accepted'].includes(a.status);
   if(!valid){await ctx.db.query('UPDATE mb_notices SET delivered=true WHERE id=$1',[n.id]);continue;}
   try{const u=await ctx.client.users.fetch(a.applicant);await u.send({...dmPayload(ctx,a,n.kind),allowedMentions:quiet});await ctx.db.query('UPDATE mb_notices SET delivered=true WHERE id=$1',[n.id]);}
   catch(e){await ctx.db.query("UPDATE mb_notices SET attempts=attempts+1,next_at=now()+interval '1 minute' WHERE id=$1",[n.id]);console.error('Applicant DM not delivered',e.code||'error');}
  }
  await deliverAccepted(ctx).catch(e=>console.error('Public acceptance delivery',e.message||e.code));
  await forumStatusWorker(ctx).catch(e=>console.error('Forum application status',e.message||e.code));
 }finally{busy=false;}
}
async function updateRecord(ctx,a,stage,first){
 const pub=stage==='public',ch=pub?await getPublicReviewChannel(ctx):await channelFor(ctx,'interview','application-records');
 const cfg=await getLayout(ctx.db,ch.guildId),allowed=new Set([ctx.client.user.id,...ctx.env.ownerIds,...['Owner','Co-Owner','Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'].map(n=>cfg.roles[n])]);
 if(ch.permissionsFor(ch.guild.roles.everyone)?.has(P.ViewChannel)||ch.permissionOverwrites.cache.some(o=>o.allow.has(P.ViewChannel)&&!allowed.has(o.id)))throw Error('Application record channel is not private. Repair template permissions.');
 const key=pub?'pub_message':'interview_message',sigkey=pub?'pub_signature':'interview_signature';
 const isHead=String(a.id)===String(first?.id),signature=a.status+':'+(a.reason??'')+(pub?'':':'+(isHead?'head':'tail'));
 let m=null;
 if(a[key]){try{m=await ch.messages.fetch(a[key]);}catch(e){if(e.code!==10008)throw e;}}
 const payload=recordPayload(a,stage,isHead);
 if(m){if(m.author.id!==ctx.client.user.id)throw Error('Unexpected record author.');await m.edit(payload);}else m=await ch.send(payload);
 await ctx.db.query('UPDATE mb_apps SET '+key+'=$2,'+sigkey+'=$3 WHERE id=$1',[a.id,m.id,signature]);
}
