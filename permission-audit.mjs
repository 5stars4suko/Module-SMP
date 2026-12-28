import {AttachmentBuilder,ChannelType as C,OverwriteType as O,PermissionFlagsBits as P,SlashCommandBuilder} from 'discord.js';
import {layout} from './policy.mjs';
import {basePerms,permissionSet} from './templates.mjs';
import {row,getLayout,guildType,requireOwner,quiet,eph} from './core.mjs';
import {roleIssue,adminRoleBlockers,describeRole} from './role-policy.mjs';

export const permissionCommand=()=>new SlashCommandBuilder()
 .setName('permission').setDescription('Audit Module Bot permissions').setDMPermission(false)
 .addSubcommand(s=>s.setName('check').setDescription('Compare live roles and channels with the Module template (ownership only)')
  .addStringOption(o=>o.setName('scope').setDescription('Server or all four configured servers').addChoices({name:'Current server',value:'current'},{name:'All four servers',value:'all'})));

export const bitMask=value=>Array.isArray(value)?value.reduce((n,b)=>n|BigInt(b),0n):BigInt(value?.bitfield??value??0);
const flagNames=Object.entries(P);
export function flagList(value){
 const b=bitMask(value),list=flagNames.filter(([,bit])=>(b&bit)!==0n).map(([name])=>name);
 const known=flagNames.reduce((m,[,v])=>m|v,0n);
 if(b&~known)list.push('UnknownBits('+String(b&~known)+')');
 return list.join(', ')||'none';
}
export const diffBits=(expected,actual)=>({missing:bitMask(expected)&~bitMask(actual),extra:bitMask(actual)&~bitMask(expected)});

// Compare actual Discord overwrites against the exact settings used by setup. Empty overwrites are harmless.
export function compareOverwrites(expected,actual){
 const live=new Map([...actual].map(o=>[o.id,o]));
 const want=new Map([...expected].map(o=>[o.id,o]));
 const result=[];
 for(const [id,w] of want){
  const a=live.get(id);
  if(!a){if(bitMask(w.allow)||bitMask(w.deny))result.push({id,kind:'missing',allow:bitMask(w.allow),deny:bitMask(w.deny)});continue;}
  if(Number(w.type)!==Number(a.type))result.push({id,kind:'type',expected:w.type,actual:a.type});
  const allow=diffBits(w.allow,a.allow),deny=diffBits(w.deny,a.deny);
  if(allow.missing||allow.extra||deny.missing||deny.extra)result.push({id,kind:'mismatch',allow,deny});
 }
 for(const [id,a] of live)if(!want.has(id)&&(bitMask(a.allow)||bitMask(a.deny)))result.push({id,kind:'unexpected',allow:bitMask(a.allow),deny:bitMask(a.deny)});
 return result;
}
function showDiff(d){return 'missing: '+flagList(d.missing)+'; extra: '+flagList(d.extra);}
function compareLine(d){
 if(d.kind==='type')return 'overwrite is wrong type (expected '+d.expected+', actual '+d.actual+')';
 if(d.kind==='mismatch')return 'allow ['+showDiff(d.allow)+']; deny ['+showDiff(d.deny)+']';
 return d.kind+' overwrite: allow ['+flagList(d.allow)+']; deny ['+flagList(d.deny)+']';
}
const sensitive=[P.Administrator,P.ManageGuild,P.ManageRoles,P.ManageChannels,P.ManageMessages,P.ManageWebhooks,P.ManageNicknames,P.ManageThreads,P.ManageEvents,P.KickMembers,P.BanMembers,P.ModerateMembers,P.MoveMembers,P.MuteMembers,P.DeafenMembers];
const botRequired=[P.ManageRoles,P.ManageChannels,P.ManageMessages,P.ViewChannel,P.ReadMessageHistory,P.SendMessages,P.EmbedLinks,P.AttachFiles,P.Connect,P.Speak,P.MoveMembers,P.ModerateMembers,P.KickMembers,P.BanMembers];
const actualFlags=[['view',P.ViewChannel],['type',P.SendMessages],['attach',P.AttachFiles],['react',P.AddReactions],['join VC',P.Connect],['speak',P.Speak],['video',P.Stream],['move',P.MoveMembers],['mute',P.MuteMembers],['deafen',P.DeafenMembers],['manage messages',P.ManageMessages],['manage channels',P.ManageChannels],['manage threads',P.ManageThreads],['use commands',P.UseApplicationCommands]];
function effectiveText(channel,role){
 const p=channel.permissionsFor(role);
 if(!p?.has(P.ViewChannel))return 'cannot view';
 const selected=actualFlags.filter(([name,flag])=>p.has(flag)&&((channel.type===C.GuildVoice)?!['type','attach','react','manage threads'].includes(name):!['join VC','speak','video','move','mute','deafen'].includes(name))).map(([n])=>n);
 return selected.join(', ')||'none';
}
async function auditGuild(ctx,guild,type){
 const lines=['=== '+type.toUpperCase()+' — '+guild.name+' ('+guild.id+') ==='];
 let count=0,warnings=0;
 const issue=s=>{count++;lines.push('ISSUE: '+s);};
 const warn=s=>{warnings++;lines.push('NOTE: '+s);};
 const cfg=await getLayout(ctx.db,guild.id);
 if(!cfg){issue('Template is not configured. Run /module setup.');return {lines,count,warnings};}
 cfg.roles??={};
 const roles=await guild.roles.fetch(),channels=await guild.channels.fetch(),me=await guild.members.fetchMe({force:true});
 const trackedNames=layout[type].roles.filter(n=>n!=='Server Booster');
 const tracked=new Set(trackedNames.map(n=>cfg.roles?.[n]).filter(Boolean));
 const roleLabel=id=>roles.get(id)?describeRole(roles.get(id)):ctx.env.ownerIds.includes(id)?'Configured ownership ('+id+')':id===ctx.client.user.id?'Module Bot ('+id+')':id;
 lines.push('Bot highest role: '+describeRole(me.roles.highest));
 const missing=flagList(botRequired.filter(p=>!me.permissions.has(p)));if(missing!=='none')issue('Bot is missing server permissions: '+missing);
 for(const role of adminRoleBlockers(roles.values(),ctx.client.user.id))issue('Administrator on non-bot role: '+describeRole(role)+' — bypasses channel restrictions.');
 const everyone=roles.get(guild.id);
 if(everyone){const high=bitMask(everyone.permissions)&bitMask(sensitive);if(high)issue('@everyone has high-risk permissions: '+flagList(high));}
 lines.push('\nROLE PERMISSIONS (guild-level)');
 for(const name of trackedNames){
  const r=roles.get(cfg.roles?.[name]);
  if(!r){issue(name+': tracked role missing');continue;}
  const prob=roleIssue(r,me);if(prob)issue(describeRole(r)+': '+prob);
  const diff=diffBits(basePerms(name),r.permissions);
  if(diff.missing||diff.extra)issue(describeRole(r)+': '+showDiff(diff));
  lines.push('  '+name+' actual: '+flagList(r.permissions)+' | expected: '+flagList(basePerms(name)));
 }
 // Check relative rank order among staff and ownership, not service/member roles.
 const ordered=trackedNames.filter(n=>['Owner','Co-Owner','Head Administrator','Administrator','Trial Administrator','Moderator','Trial Moderator','Helper','Partner Manager'].includes(n));
 for(let i=1;i<ordered.length;i++){
  const above=roles.get(cfg.roles?.[ordered[i-1]]),below=roles.get(cfg.roles?.[ordered[i]]);
  if(above&&below&&above.comparePositionTo(below)<=0)issue(above.name+' should be above '+below.name+' in role hierarchy.');
 }
 for(const r of roles.values()){
  if(r.id===guild.id||tracked.has(r.id)||r.managed&&r.tags?.botId===ctx.client.user.id)continue;
  const high=bitMask(r.permissions)&bitMask(sensitive);
  if(high&&!r.permissions.has(P.Administrator))warn('Unmanaged role with elevated permissions: '+describeRole(r)+' ['+flagList(high)+']; review intentionally assigned exceptions.');
 }
 const active=type==='interview'?await row(ctx.db,"SELECT applicant FROM mb_apps WHERE status='ready' LIMIT 1"):null;
 function auditChannel(ch,name,scope,categoryId){
  if(!ch){issue(name+': tracked channel missing');return;}
  const expected=permissionSet(ctx,guild,cfg,scope);
  if(scope==='current'&&active&&ch.permissionOverwrites.cache.has(active.applicant)){
   // A single temporary, authorized override is legitimate during an active interview.
   expected.push({id:active.applicant,type:O.Member,allow:[P.ViewChannel,P.Connect,P.Speak,P.Stream,P.UseVAD],deny:[P.UseSoundboard,P.UseExternalSounds]});
  }
  for(const diff of compareOverwrites(expected,ch.permissionOverwrites.cache.values()))issue(name+' / '+roleLabel(diff.id)+': '+compareLine(diff));
  if(categoryId&&ch.parentId!==categoryId)warn(name+': moved outside the managed category.');
  if(scope==='current'&&ch.userLimit!==2)issue(name+': user limit is '+ch.userLimit+'; expected 2.');
  if(ch.type!==C.GuildCategory){
   lines.push('  Effective role permissions for '+name+':');
   if(everyone)lines.push('    @everyone: '+effectiveText(ch,everyone));
   for(const rname of trackedNames){const r=roles.get(cfg.roles?.[rname]);if(r)lines.push('    '+rname+': '+effectiveText(ch,r));}
  }
 }
 lines.push('\nCHANNEL PERMISSIONS / EFFECTIVE ACCESS');
 for(const [area,items] of layout[type].areas){
  const catId=cfg.categories?.[area],cat=channels.get(catId);
  if(cat&&cat.type!==C.GuildCategory)issue(area+': expected a category, found a different channel type.');
  else auditChannel(cat,'Category '+area,'ownership');
  for(const [name,scope,voice] of items){
   const ch=channels.get(cfg.channels?.[name]);
   if(ch&&ch.type!==(voice?C.GuildVoice:C.GuildText)){issue(name+': unexpected channel type.');continue;}
   auditChannel(ch,name,scope,catId);
  }
 }
 lines.push('\nSummary: '+count+' issue(s), '+warnings+' note(s).');
 return {lines,count,warnings};
}
export async function handlePermission(ctx,i){
 if(!i.isChatInputCommand()||i.commandName!=='permission')return false;
 requireOwner(ctx.env,i);
 await i.deferReply({flags:eph});
 const selected=i.options.getString('scope')==='all'?Object.entries(ctx.env.ids):[[guildType(ctx.env,i.guildId),i.guildId]];
 const results=[];
 for(const [type,id] of selected){
  try{
   const g=ctx.client.guilds.cache.get(id);if(!g)throw Error('Bot cannot access this configured server.');
   results.push({type,...await auditGuild(ctx,g,type)});
  }catch(e){results.push({type,count:1,warnings:0,lines:['=== '+type+' ===','ISSUE: Audit failed: '+(e.message||e.code)]});}
 }
 const total=results.reduce((n,r)=>n+r.count,0);
 const report=['MODULE BOT — PERMISSION CHECK',new Date().toISOString(),'Read-only comparison against the current Module template. No settings were changed.','Effective role examples include @everyone and a single role; additional member roles, member overrides and the guild owner may change actual access. Dynamic tickets and unrelated channels are outside this template audit.','',...results.flatMap(r=>[...r.lines,''])].join('\n');
 const file=new AttachmentBuilder(Buffer.from(report,'utf8'),{name:'module-permission-report.txt'});
 await i.editReply({content:(total?'⚠️ '+total+' permission issue(s) found.':'✅ No managed template mismatches detected.')+'\n'+results.map(r=>r.type+': '+r.count+' issue(s), '+r.warnings+' note(s)').join('\n')+'\nOpen the attached report for exact missing or extra permissions, hierarchy details and typing/voice access. No permissions were changed.',files:[file],allowedMentions:quiet});
 return true;
}
