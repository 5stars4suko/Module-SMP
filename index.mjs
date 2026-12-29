import {adminPanelCommand,handleAdminPanel} from './staff-panel.mjs';
import {handleForumEvent} from './application-forum.mjs';
import {initWelcome,welcomeCommand,handleWelcome,sendWelcome} from './welcome.mjs';
import {permissionCommand,handlePermission} from './permission-audit.mjs';
import 'dotenv/config';
import pg from 'pg';
import {Client,GatewayIntentBits as I,Events,SlashCommandBuilder,PermissionFlagsBits as P,MessageFlags,ChannelType as C} from 'discord.js';
import {readConfig,guildType,requireOwner,isOwner,initCore,getLayout,enqueueSync,syncMember,syncAll,diagnoseRoles,row,rows,quiet,eph,channelFor,embed,roleState} from './core.mjs';
import {initMinecraft,minecraftCommand,handleMinecraft,linkCode,statusText,playerStatsText} from './minecraft.mjs';
import {initWhitelistChannel,whitelistChannelEnabled,handleWhitelistMessage,startWhitelistNotifications} from './whitelist-channel.mjs';
import {initTickets,handleTicket,ticketChannelDeleted} from './tickets.mjs';
import {initApplications,appCommands,handleApplications,applicationWorker} from './applications.mjs';
import {quotaCommands,handleQuota,quotaWorker} from './quotas.mjs';
import {setupTemplate,customPanel} from './templates.mjs';
import {startServer} from './server.mjs';
import {staffRanks} from './policy.mjs';
import {randomUUID} from 'node:crypto';
const env=readConfig(process.env),db=new pg.Pool({connectionString:env.db,max:10});
await initCore(db);await initMinecraft(db);await initWhitelistChannel(db);await initTickets(db);await initApplications(db);await initWelcome(db);
const client=new Client({intents:[I.Guilds,I.GuildMembers,I.GuildVoiceStates,I.GuildMessages,I.MessageContent]});
const ctx={env,db,client};
const moduleCommand=new SlashCommandBuilder().setName('module').setDescription('Module Bot server setup and access').setDMPermission(false)
 .addSubcommand(s=>s.setName('setup').setDescription('Create this configured server template (server owner)').addStringOption(o=>o.setName('confirm').setDescription('Type SETUP to confirm').setRequired(true)))
 .addSubcommand(s=>s.setName('access').setDescription('Refresh your authorized role access'))
 .addSubcommand(s=>s.setName('diagnose').setDescription('Check live role hierarchy and Administrator permissions (ownership)'))
 .addSubcommand(s=>s.setName('sync').setDescription('Synchronize approved roles for one member (ownership)').addUserOption(o=>o.setName('member').setDescription('Member').setRequired(true)))
 .addSubcommand(s=>s.setName('admit').setDescription('Register an already approved SMP member (ownership)').addUserOption(o=>o.setName('member').setDescription('Member').setRequired(true)).addStringOption(o=>o.setName('confirm').setDescription('Type ADMIT after verifying acceptance').setRequired(true)));
const panelCommand=new SlashCommandBuilder().setName('panel').setDescription('Post a configurable information panel in a managed channel').setDMPermission(false)
 .addChannelOption(o=>o.setName('channel').setDescription('Managed text channel').addChannelTypes(C.GuildText).setRequired(true))
 .addStringOption(o=>o.setName('content').setDescription('Actual information, recipes, kit details, mods, rules, etc.').setRequired(true).setMaxLength(3800));
const dashboardCommand=new SlashCommandBuilder().setName('dashboard').setDescription('Get the Module Bot dashboard link').setDMPermission(false);
const modCommand=new SlashCommandBuilder().setName('moderation').setDescription('Individual moderation actions').setDMPermission(false);
for(const a of ['warn','timeout','kick','ban']){
 modCommand.addSubcommand(s=>{s.setName(a).setDescription(a+' a member').addUserOption(o=>o.setName('member').setDescription('Member').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(250));if(a==='timeout')s.addIntegerOption(o=>o.setName('minutes').setDescription('Timeout duration').setRequired(true).setMinValue(1).setMaxValue(1440));if(['kick','ban'].includes(a))s.addStringOption(o=>o.setName('confirm').setDescription('Type CONFIRM').setRequired(true));return s;});
}
const ticketTransfer=new SlashCommandBuilder().setName('ticket').setDescription('Support ticket assignment').setDMPermission(false).addSubcommand(s=>s.setName('transfer').setDescription('Transfer the current claimed support ticket').addUserOption(o=>o.setName('member').setDescription('Authorized support staff').setRequired(true)));
const cmds=appCommands(),quota=quotaCommands(),permission=permissionCommand(),welcome=welcomeCommand(),adminPanel=adminPanelCommand();
const commandSets={
 public:[moduleCommand,permission,welcome,adminPanel,cmds[0],panelCommand,modCommand,ticketTransfer,dashboardCommand],
 interview:[moduleCommand,permission,welcome,cmds[0],cmds[1],panelCommand],
 staff:[moduleCommand,permission,welcome,...quota,panelCommand],
 private:[moduleCommand,permission,welcome,cmds[0],minecraftCommand(),panelCommand,modCommand,dashboardCommand]
};
async function ownerTools(i,type){
 if(i.commandName==='module'){
  await i.deferReply({flags:eph});
  const sub=i.options.getSubcommand();
  if(sub==='setup'){
   requireOwner(env,i);if(i.guild.ownerId!==i.user.id)throw Error('The actual server owner must run template setup.');if(i.options.getString('confirm',true)!=='SETUP')throw Error('Type SETUP to confirm.');
   await i.editReply('Creating or refreshing the managed '+type+' template. Unrelated resources will not be deleted.');
   const result=await setupTemplate(ctx,i.guild);await i.editReply(result);
  }else if(sub==='diagnose'){
   requireOwner(env,i);await i.editReply({content:(await diagnoseRoles(ctx,i.guild)).slice(0,1950),allowedMentions:quiet});
  }else if(sub==='access'){
   await syncMember(ctx,i.guild,i.user.id);await i.editReply('Verified application and staff access synchronized.');
  }else{
   requireOwner(env,i);const member=i.options.getUser('member',true);
   if(member.bot)throw Error('Cannot enroll a bot.');
   if(sub==='admit'){
    if(i.options.getString('confirm',true)!=='ADMIT')throw Error('Type ADMIT to confirm.');
    await db.query('INSERT INTO mb_access(user_id,smp) VALUES($1,true) ON CONFLICT(user_id) DO UPDATE SET smp=true',[member.id]);await db.query('INSERT INTO mb_events(actor,metric,amount,source,reason) VALUES($1,$2,0,$3,$4)',[i.user.id,'access-audit',randomUUID(),'Owner manually verified existing SMP member '+member.id]);
   }
   await enqueueSync(db,member.id);await i.editReply('Verified role synchronization queued.');
  }return true;
 }
 if(i.commandName==='panel'){
  requireOwner(env,i);await i.deferReply({flags:eph});
  const cfg=await getLayout(db,i.guildId),ch=i.options.getChannel('channel',true),name=Object.entries(cfg?.channels??{}).find(([,id])=>id===ch.id)?.[0];
  if(!name||['application-review','application-records','staff-evaluations','promotions-demotions'].includes(name))throw Error('Select a non-sensitive managed information channel.');
  await customPanel(ctx,i,name,i.options.getString('content',true));await i.editReply('Information panel posted in <#'+ch.id+'>.');return true;
 }
 if(i.commandName==='dashboard'){
  if(!env.dashboard)throw Error('Dashboard URL is not configured.');await i.reply({content:env.dashboard.startsWith('https://')?env.dashboard:'https://'+env.dashboard,flags:eph,allowedMentions:quiet});return true;
 }
 return false;
}
async function moderate(i){
 const st=await roleState(db,i.user.id),owned=isOwner(env,i.user.id);
 if(!owned&&!staffRanks.includes(st?.rank))throw Error('Staff rank required.');
 const a=i.options.getSubcommand(),allowed={warn:['Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'],timeout:['Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'],kick:['Moderator','Trial Administrator','Administrator','Head Administrator'],ban:['Administrator','Head Administrator']};
 if(!owned&&!allowed[a].includes(st.rank))throw Error('Insufficient staff rank.');
 await i.deferReply({flags:eph});
 const user=i.options.getUser('member',true),m=await i.guild.members.fetch({user:user.id,force:true}),actor=await i.guild.members.fetch({user:i.user.id,force:true}),reason=i.options.getString('reason',true);
 if(user.id===i.user.id||user.id===client.user.id||isOwner(env,user.id)||user.id===i.guild.ownerId||!m.manageable||(!owned&&actor.roles.highest.comparePositionTo(m.roles.highest)<=0))throw Error('Target cannot be moderated.');
 if(['kick','ban'].includes(a)&&i.options.getString('confirm',true)!=='CONFIRM')throw Error('Type CONFIRM.');
 if(a==='timeout'){if(!m.moderatable||!actor.permissions.has(P.ModerateMembers))throw Error('Missing timeout permission.');await m.timeout(i.options.getInteger('minutes',true)*60000,reason);}
 if(a==='kick'){if(!m.kickable||!actor.permissions.has(P.KickMembers))throw Error('Missing kick permission.');await m.kick(reason);}
 if(a==='ban'){if(!m.bannable||!actor.permissions.has(P.BanMembers))throw Error('Missing ban permission.');await m.ban({reason});}
 await db.query('INSERT INTO mb_events(actor,metric,amount,source,reason) VALUES($1,$2,0,$3,$4)',[i.user.id,'moderation-audit',randomUUID(),a+' '+user.id+' '+reason]);
 try{const logs=await channelFor(ctx,'staff','staff-reports');await logs.send({embeds:[embed('Moderation: '+a,'Staff: <@'+i.user.id+'>\nMember: '+user.id+'\nServer: '+i.guild.name+'\nReason: '+reason)],allowedMentions:quiet});}catch{}
 await i.editReply('Moderation action recorded.');
}
async function transfer(i){
 await i.deferReply({flags:eph});
 const t=await row(db,"SELECT * FROM pv_tickets WHERE guild=$1 AND channel=$2 AND status='open'",[i.guildId,i.channelId]);if(!t)throw Error('Use this inside an open support ticket.');
 const actor=await i.guild.members.fetch(i.user.id),target=await i.guild.members.fetch(i.options.getUser('member',true).id);
 if(i.user.id===t.opener||target.id===t.opener||target.user.bot||(!isOwner(env,i.user.id)&&(!t.staff_roles.some(id=>actor.roles.cache.has(id))||t.claimed_by!==actor.id))||!t.staff_roles.some(id=>target.roles.cache.has(id)))throw Error('Only the claimant or ownership can transfer to another authorized staff member.');
 const r=await db.query("UPDATE pv_tickets SET claimed_by=$2,claimed_at=now() WHERE id=$1 AND status='open' AND claimed_by IS NOT DISTINCT FROM $3",[t.id,target.id,t.claimed_by]);if(!r.rowCount)throw Error('Ticket changed; try again.');
 await db.query("INSERT INTO mb_events(actor,metric,amount,source) VALUES($1,'claims',1,$2) ON CONFLICT(source) DO NOTHING",[target.id,'ticket-claim:'+t.id+':'+target.id]);
 await i.channel.send({content:'Ticket transferred to <@'+target.id+'>.',allowedMentions:quiet});await i.editReply('Ticket transferred.');
}
async function mcButton(i){
 const cfg=await getLayout(db,i.guildId);
 if(i.guildId!==env.ids.private||i.channelId!==cfg?.channels.information||i.message.id!==cfg?.messages.info)throw Error('Use the private SMP information panel.');
 const ac=await row(db,'SELECT smp FROM mb_access WHERE user_id=$1',[i.user.id]);if(!ac?.smp&&!isOwner(env,i.user.id))throw Error('SMP access required.');
 await i.deferReply({flags:eph});const a=i.customId.split(':')[2];let out;
 if(a==='link'){const code=await linkCode(db,env.ids.private,i.user.id);out='Your one-time code: **'+code+'**. Run `/starlink '+code+'` within 10 minutes. Keep it private.';}
 else if(a==='status')out=statusText(await row(db,'SELECT data,last_seen FROM pv_mc_status WHERE guild=$1',[env.ids.private]));
 else if(a==='stats')out=await playerStatsText(db,env.ids.private,i.user.id);
 else throw Error('Unknown action.');await i.editReply({content:out,allowedMentions:quiet});
}
client.on(Events.InteractionCreate,async i=>{
 try{
  const type=guildType(env,i.guildId);
  // Only the acknowledged applicant can use DM acknowledgment controls.
  if(!type&&!(i.isButton()&&!i.guildId&&i.customId.startsWith('mb:ack:')))return;
  if(i.isChatInputCommand()&&await ownerTools(i,type))return;
  if(await handlePermission(ctx,i))return;
  if(await handleWelcome(ctx,i))return;
  if(await handleAdminPanel(ctx,i))return;
  if(await handleQuota(ctx,i))return;
  if(i.isButton()&&i.customId.startsWith('mb:mc:'))return await mcButton(i);
  if(await handleApplications(ctx,i))return;
  if(i.isChatInputCommand()&&i.commandName==='moderation'&&['public','private'].includes(type))return await moderate(i);
  if(i.isChatInputCommand()&&i.commandName==='ticket'&&type==='public')return await transfer(i);
  if(type==='public'&&await handleTicket(i,db))return;
  if(type==='private'&&i.isChatInputCommand()&&i.commandName==='minecraft'){
   const st=await roleState(db,i.user.id),ac=await row(db,'SELECT smp FROM mb_access WHERE user_id=$1',[i.user.id]);
   const admin=isOwner(env,i.user.id)||['Administrator','Head Administrator'].includes(st?.rank);
   const sub=i.options.getSubcommand();if(!admin&&!ac?.smp)throw Error('SMP access required.');if(['whitelist','job'].includes(sub)&&!admin)throw Error('Authorized administrator required.');
   await handleMinecraft(i,db,admin);
  }
 }catch(e){
  console.error('Interaction error',e.code||e.message);
  const payload={content:e.code?'Operation could not be completed. Check bot permissions and deployment logs.':String(e.message).slice(0,400),allowedMentions:quiet};
  if(i.deferred||i.replied)await i.editReply(payload).catch(()=>{});else await i.reply({...payload,flags:eph}).catch(()=>{});
 }
});
client.on(Events.GuildMemberAdd,m=>{
 if(!guildType(env,m.guild.id)||m.user.bot)return;
 syncMember(ctx,m.guild,m.id).catch(()=>enqueueSync(db,m.id).catch(()=>{}))
  .then(()=>sendWelcome(ctx,m)).catch(e=>console.error('Welcome message failed in '+m.guild.id,e.code||e.message));
});
client.on(Events.ThreadCreate,(thread,newlyCreated)=>{if(newlyCreated)handleForumEvent(ctx,thread).catch(e=>console.error('Forum ingestion',e.code||e.message));});
client.on(Events.MessageCreate,m=>{if(!m.author.bot&&m.channel.isThread?.()&&m.id===m.channel.id)handleForumEvent(ctx,m.channel).catch(e=>console.error('Forum ingestion',e.code||e.message));});
client.on(Events.ChannelDelete,ch=>{if(ch.guildId===env.ids.public)ticketChannelDeleted(db,ch).catch(()=>{});});
if(whitelistChannelEnabled){
 client.on(Events.MessageCreate,m=>{if(m.guildId===env.ids.private)handleWhitelistMessage(m,db,env.ids.private).catch(e=>console.error('Whitelist message failed',e.code||'error'));});
 startWhitelistNotifications(client,db,env.ids.private);
}
let syncing=false;
async function syncWorker(){
 if(syncing||!client.isReady())return;syncing=true;
 try{for(const r of await rows(db,'SELECT user_id,requested::text AS request_key FROM mb_sync_pending ORDER BY requested LIMIT 10')){
  try{await syncAll(ctx,r.user_id);await db.query('DELETE FROM mb_sync_pending WHERE user_id=$1 AND requested=$2',[r.user_id,r.request_key]);}catch(e){console.error('Role sync pending for '+r.user_id,e.message||e.code);await db.query('UPDATE mb_sync_pending SET requested=now() WHERE user_id=$1 AND requested=$2',[r.user_id,r.request_key]);}
 }}finally{syncing=false;}
}
client.once(Events.ClientReady,async()=>{
 console.log('Module Bot online.');
 for(const [type,id] of Object.entries(env.ids)){
  try{const g=await client.guilds.fetch(id);await g.commands.set(commandSets[type].map(c=>c.toJSON()));console.log('Registered '+type+' commands');}
  catch(e){console.error('Could not register '+type+' server commands',e.code||e.message);}
 }
});
const schedule=(fn,ms)=>{setInterval(()=>fn().catch(e=>console.error('Worker error',e.code||e.message)),ms).unref();};
schedule(()=>applicationWorker(ctx),5000);schedule(()=>syncWorker(),10000);schedule(()=>quotaWorker(ctx),60000);
startServer({client,db,guild:env.ids.private,secret:env.secret,enabled:true,ownerIds:env.ownerIds});
await client.login(env.token);
