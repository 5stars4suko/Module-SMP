import {ChannelType as C,OverwriteType as O,PermissionFlagsBits as P,ActionRowBuilder,ButtonBuilder,ButtonStyle,EmbedBuilder} from 'discord.js';
import {layout,staffRanks,owners,colors,targets,metrics} from './policy.mjs';
import {rules,requirements,responsibilities,staffRules} from './content.mjs';
import {embed,getLayout,saveLayout,guildType,quiet,isOwner,syncMember} from './core.mjs';
import {ticketPanelPayload} from './tickets.mjs';
import {whitelistChannelEnabled} from './whitelist-channel.mjs';
export const templateLocks=new Set();
const locks=templateLocks,read=[P.ViewChannel,P.ReadMessageHistory],write=[P.SendMessages,P.AttachFiles,P.EmbedLinks,P.AddReactions],threads=[P.SendMessagesInThreads,P.CreatePublicThreads,P.CreatePrivateThreads];
const noText=[...write,...threads,P.SendTTSMessages,P.SendPolls].filter(Boolean);
const noVoice=[P.Speak,P.Stream,P.UseSoundboard,P.UseExternalSounds,P.UseVAD].filter(Boolean);
const reviewers=['Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'];
const management=['Head Administrator','Administrator','Trial Administrator'];
const botAccess=[...read,...write,P.ManageChannels,P.ManageRoles,P.ManageMessages,P.Connect,P.Speak,P.MoveMembers,P.Stream,P.SendMessagesInThreads,P.AttachFiles].filter(Boolean);
const unique=a=>[...new Set(a.filter(x=>typeof x==='bigint'))];
export const basePerms=name=>{
 if(owners.includes(name))return [P.ManageGuild,P.ManageRoles,P.ManageChannels,P.ManageMessages,P.ModerateMembers,P.KickMembers,P.BanMembers,P.MoveMembers,P.ViewAuditLog];
 if(name==='Head Administrator'||name==='Administrator')return [P.ManageMessages,P.ModerateMembers,P.KickMembers,P.BanMembers,P.MoveMembers,P.ViewAuditLog];
 if(['Trial Administrator','Moderator'].includes(name))return [P.ManageMessages,P.ModerateMembers,P.KickMembers,P.MoveMembers];
 if(name==='Trial Moderator')return [P.ManageMessages,P.ModerateMembers,P.MoveMembers];
 return [];
};
export function permissionSet(ctx,g,cfg,scope){
 const r=cfg.roles,entries=new Map();
 const put=(id,type,allow=[],deny=[])=>{if(!id)return;const old=entries.get(id)??{id,type,allow:[],deny:[]};old.allow=unique([...old.allow,...allow]);old.deny=unique([...old.deny,...deny]).filter(x=>!old.allow.includes(x));entries.set(id,old);};
 const rr=(names,allow,deny=[])=>names.forEach(name=>put(r[name],O.Role,allow,deny));
 const publicVisible=scope.startsWith('public')||scope.startsWith('community')||scope==='partners-write'||scope==='interview-read';
 put(g.id,O.Role,publicVisible?read:[],publicVisible?[...noText,P.Connect,...noVoice]:[P.ViewChannel,...noText,P.Connect,...noVoice]);
 put(g.client.user.id,O.Member,botAccess);
 for(const id of ctx.env.ownerIds)put(id,O.Member,botAccess);
 if(!['ownership','ownership-voice'].includes(scope))rr(owners,botAccess);
 const say=[...read,...write],voice=[P.ViewChannel,P.Connect,P.Speak,P.Stream,P.UseVAD].filter(Boolean);
 if(scope==='public-read')rr(management,say);
 if(scope==='partners-write')rr([...management,'Partner Manager'],say);
 if(scope==='community-write')rr(['Community Member','SMP Member',...staffRanks],say);
 if(scope==='community-voice')rr(['Community Member','SMP Member',...staffRanks],voice);
 if(scope==='review')rr(reviewers,say);
 if(scope==='interview-read')rr(staffRanks,say);
 if(scope==='waiting'){
  rr(['SMP Applicant','Staff Applicant'],[P.ViewChannel,P.Connect],noVoice);
  rr([...reviewers,'Interviewer'],voice);
 }
 if(scope==='current'){
  rr(['SMP Applicant','Staff Applicant'],[P.ViewChannel,P.Speak,P.Stream,P.UseVAD].filter(Boolean),[P.Connect,...[P.UseSoundboard,P.UseExternalSounds].filter(Boolean)]);
  rr([...reviewers,'Interviewer'],voice);
 }
 if(scope==='staff-read')rr(staffRanks,read,noText);
 if(scope==='staff-write')rr(staffRanks,say);
 if(scope==='staff-voice')rr(staffRanks,voice);
 if(scope==='management-write')rr(management,say);
 if(scope==='private-read') {rr(['SMP Member',...staffRanks],read,noText);rr(management,say);}
 if(scope==='private-write')rr(['SMP Member',...staffRanks],say);
 if(scope==='private-voice')rr(['SMP Member',...staffRanks],voice);
 
 // ownership scope has no overrides granting any ordinary staff role access.
 return [...entries.values()];
}
const btn=(id,label,style=ButtonStyle.Primary)=>new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const action=(...components)=>new ActionRowBuilder().addComponents(...components);
const bullets=list=>list.map(x=>'• '+x).join('\n');
async function post(g,cfg,key,channel,payload){
 const ch=await g.channels.fetch(cfg.channels[channel]);if(!ch?.isTextBased())throw Error('Missing template channel: '+channel);
 let m=null;if(cfg.messages[key]){try{m=await ch.messages.fetch(cfg.messages[key]);}catch(e){if(e.code!==10008)throw e;}}
 const data={...payload,allowedMentions:quiet};
 if(m){if(m.author.id!==g.client.user.id)throw Error('Tracked panel is not owned by Module Bot.');await m.edit(data);}
 else{m=await ch.send(data);cfg.messages[key]=m.id;}
 return m;
}
function ruleEmbeds(){
 const out=[];for(let i=0;i<rules.length;i+=9){
  const s=rules.slice(i,i+9).map(([name,body],j)=>'**'+String(i+j+1).padStart(2,'0')+' ┃ '+name+'**\n'+body).join('\n\n');
  out.push(embed('📜 ┃ MODULE SMP DISCORD RULES'+(i?' — continued':''),s+(i?'\n\nStaff reserve the right to take appropriate moderation action. By remaining in Module SMP, you agree to follow these rules.':'')));
 }return out;
}
export async function setupTemplate(ctx,g){
 const type=guildType(ctx.env,g.id);if(!type)throw Error('This server is not configured.');
 if(!isOwner(ctx.env,g.ownerId))throw Error('The configured Owner or Co-Owner must own this server before setup.');
 if(type==='interview'&&(await ctx.db.query("SELECT 1 FROM mb_apps WHERE status='ready' LIMIT 1")).rowCount)throw Error('Finish or release the current interview before refreshing its template.');
 if(locks.has(g.id))throw Error('Setup is already running.');
 locks.add(g.id);
 try{
  const liveRoles=await g.roles.fetch();await g.channels.fetch();
  const me=await g.members.fetchMe({force:true});
  if(!me.permissions.has(P.ManageRoles|P.ManageChannels))throw Error('Module Bot needs Manage Roles and Manage Channels.');
  const cfg=await getLayout(ctx.db,g.id)??{roles:{},categories:{},channels:{},messages:{},applicationsOpen:true};cfg.roles??={};cfg.categories??={};cfg.channels??={};cfg.messages??={};
  const save=()=>saveLayout(ctx.db,g.id,type,cfg);await save();
  for(const name of layout[type].roles){
   let role=liveRoles.get(cfg.roles[name]);
   if(role&&!role.editable)throw Error('Tracked role is missing bot hierarchy: '+name);
   if(!role){
    role=await g.roles.create({name,color:colors[name]??0x9466ed,permissions:basePerms(name),reason:'Module Bot managed template'});
    cfg.roles[name]=role.id;await save();
   }else if(role.permissions.has(P.Administrator)){throw Error('Remove Administrator from managed role '+name+' before setup.');}
  }
  for(const [area,channels] of layout[type].areas){
   let cat=g.channels.cache.get(cfg.categories[area]);
   if(!cat){cat=await g.channels.create({name:'✦・'+area,type:C.GuildCategory,permissionOverwrites:permissionSet(ctx,g,cfg,'ownership'),reason:'Module Bot template'});cfg.categories[area]=cat.id;await save();}
   if(cat.type!==C.GuildCategory)throw Error('Invalid tracked category.');
   for(const [name,scope,voice] of channels){
    let ch=g.channels.cache.get(cfg.channels[name]);
    const options={name,type:voice?C.GuildVoice:C.GuildText,parent:cat.id,permissionOverwrites:permissionSet(ctx,g,cfg,scope),...(scope==='current'?{userLimit:2}:{}),reason:'Module Bot managed template'};
    if(!ch){ch=await g.channels.create(options);cfg.channels[name]=ch.id;await save();}
    else{
     if(ch.type!==options.type)throw Error('Tracked channel has changed type: '+name);
     // Only managed resources are updated; never rename or delete unrelated channels.
     await ch.permissionOverwrites.set(options.permissionOverwrites,'Module Bot template permissions');
     if(scope==='current'&&ch.userLimit!==2)await ch.setUserLimit(2);
    }
   }
  }
  if(type==='public'){
   await post(g,cfg,'welcome','welcome',{embeds:[embed('Welcome to Module SMP','Read the rules, view the application requirements and use the application panel to apply. Open a support ticket if you need help.')]});await save();
   await post(g,cfg,'rules','rules',{embeds:ruleEmbeds()});await save();
   await post(g,cfg,'requirements','application-requirements',{embeds:Object.entries(requirements).map(([k,v])=>embed(k+' requirements',bullets(v)))});await save();
   await post(g,cfg,'apply-smp','apply',{embeds:[embed('🌌 SMP Member Applications','Choose Video or Streamer. Approved applications move to the interview server. If accepted and public announcements are configured, your submitted answers may be published publicly.')],components:[action(btn('mb:form:video','Video Application'),btn('mb:form:streamer','Streamer Application',ButtonStyle.Success))]});await save();
   await post(g,cfg,'apply-staff','apply',{embeds:[embed('🛡 Staff Applications','Apply for Helper or Partner Manager. Helper is the moderation entry rank. If accepted and public announcements are configured, your submitted answers may be published publicly.')],components:[action(btn('mb:form:helper','Apply for Helper'),btn('mb:form:partner','Apply for Partner Manager',ButtonStyle.Success))]});await save();
   await post(g,cfg,'status','application-status',{embeds:[embed('Application status',cfg.applicationsOpen===false?'Applications are closed. Existing reviews continue.':'Applications are open. Visit #apply.')]});await save();
   const m=await post(g,cfg,'support','open-ticket',ticketPanelPayload());await save();
   const roles=[...owners,...staffRanks].map(n=>cfg.roles[n]).filter(Boolean);
   await ctx.db.query('INSERT INTO pv_ticket_config(guild,panel_channel,panel_message,category,staff_roles) VALUES($1,$2,$3,$4,$5) ON CONFLICT(guild) DO UPDATE SET panel_channel=EXCLUDED.panel_channel,panel_message=EXCLUDED.panel_message,category=EXCLUDED.category,staff_roles=EXCLUDED.staff_roles',[g.id,cfg.channels['open-ticket'],m.id,cfg.categories.SUPPORT,roles]);
  }
  if(type==='interview'){
   await post(g,cfg,'welcome','welcome',{embeds:[embed('Welcome to the Interview Server','Approved applicants can use the access button and wait for staff to call them. Text channels are read-only.')]});await save();
   await post(g,cfg,'rules','rules',{embeds:ruleEmbeds()});await save();
   await post(g,cfg,'info','interview-information',{embeds:[embed('Interview information','Interviews are called in order of public application approval. Wait for a DM, enter the silent waiting room, and staff will move you to Current Interview. Only two people should be in the interview.')]});await save();
   await post(g,cfg,'access','interview-access',{embeds:[embed('Interview Access','Verify your passed initial review and unlock the Waiting Room.')],components:[action(btn('mb:access:verify','Verify Application'))]});await save();
  }
  if(type==='staff'){
   await post(g,cfg,'welcome','welcome',{embeds:[embed('Welcome to the Module SMP Staff Team','Read the staff rules, responsibilities and quotas. Staff communication stays in this server.')]});await save();
   await post(g,cfg,'staff-rules','staff-rules',{embeds:[embed('Staff rules',bullets(staffRules))]});await save();
   for(const [name,list] of Object.entries(responsibilities)){
    await post(g,cfg,'responsibility:'+name,'staff-responsibilities',{embeds:[embed(name,bullets(list),colors[name])]});await save();
   }
   for(const [name,t] of Object.entries(targets)){
    await post(g,cfg,'quota:'+name,'quotas',{embeds:[embed(name+' — Weekly quota',Object.entries(t).map(([key,v])=>'• '+metrics[key]+': **'+(key==='minutes'?v/60+' hours':v)+'**').join('\n')+'\n\nDo not issue unnecessary punishments. Approved leave and unavailable assignments are exempted by ownership.',colors[name])]});await save();
   }
  }
  if(type==='private'){
   const info='**1. Access** — Accepted applicants must acknowledge the rules.\n**2. Whitelist** — Post your exact Java username in #whitelist after receiving SMP Member. Wait for a verified result.\n**3. Account linking** — Press Link Account and run /starlink CODE in Minecraft within 10 minutes.\n**4. Server details and required mods** — Staff can configure the actual server address, mods and gameplay rules with /panel.\n**5. Status and stats** — Use the buttons below.';
   await post(g,cfg,'info','information',{embeds:[embed('🌌 Private SMP Information',info)],components:[action(btn('mb:mc:link','Link Account'),btn('mb:mc:status','Check Status',ButtonStyle.Secondary),btn('mb:mc:stats','My Stats',ButtonStyle.Secondary))]});await save();
   await post(g,cfg,'whitelist','whitelist',{embeds:[embed('Whitelist information',whitelistChannelEnabled?'Post one exact Minecraft Java username per message (or IGN: Username). The bot confirms actual whitelist membership through the Paper bridge.':'Automatic reading is disabled. Ask staff for whitelist access.')]});await save();
   if(whitelistChannelEnabled)await ctx.db.query('INSERT INTO pv_whitelist_channel(guild,channel,allowed_role,enabled) VALUES($1,$2,$3,true) ON CONFLICT(guild) DO UPDATE SET channel=EXCLUDED.channel,allowed_role=EXCLUDED.allowed_role,enabled=true,updated=now()',[g.id,cfg.channels.whitelist,cfg.roles['SMP Member']]);
  }
  for(const id of ctx.env.ownerIds)await syncMember(ctx,g,id).catch(e=>console.error('Ownership role sync',e.code||e.message));
  return 'Module '+type+' template ready. Existing unrelated channels and roles were preserved. Existing members can be enrolled or synced individually.';
 }finally{locks.delete(g.id);}
}
export async function customPanel(ctx,i,name,content){
 const cfg=await getLayout(ctx.db,i.guildId);if(!cfg?.channels?.[name])throw Error('Select a managed channel.');
 const key='custom:'+name,m=await post(i.guild,cfg,key,name,{embeds:[embed(name.replaceAll('-',' ').toUpperCase(),content)]});await saveLayout(ctx.db,i.guildId,guildType(ctx.env,i.guildId),cfg);return m;
}
