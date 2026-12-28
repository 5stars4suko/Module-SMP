import {EmbedBuilder,PermissionFlagsBits as P,MessageFlags} from 'discord.js';
import {guildOK,keyOK} from './minecraft-policy.mjs';
import {staffRanks,layout,ranks,reviewRank} from './policy.mjs';
import {roleIssue,adminRoleBlockers,describeRole} from './role-policy.mjs';
export const quiet={parse:[],repliedUser:false};
export const eph=MessageFlags.Ephemeral;
export function readConfig(env){
 const ids={public:env.PUBLIC_GUILD_ID,interview:env.INTERVIEW_GUILD_ID,staff:env.STAFF_GUILD_ID,private:env.PRIVATE_GUILD_ID};
 if(Object.values(ids).some(x=>!guildOK(x))||new Set(Object.values(ids)).size!==4)throw Error('Set four distinct Discord server IDs.');
 const ownerIds=[env.OWNER_ID,env.CO_OWNER_ID];if(ownerIds.some(x=>!guildOK(x))||new Set(ownerIds).size!==2)throw Error('Set distinct OWNER_ID and CO_OWNER_ID.');
 if(!env.DATABASE_URL||!env.DISCORD_TOKEN||!keyOK(env.MINECRAFT_BRIDGE_TOKEN))throw Error('Set DATABASE_URL, DISCORD_TOKEN and a 64-character lowercase hex bridge token.');
 const invites={interview:env.INTERVIEW_INVITE||'https://discord.gg/xnPkd6yr9',private:env.PRIVATE_INVITE||'https://discord.gg/yg6T4SnD9D',staff:env.STAFF_INVITE||'https://discord.gg/MjYmaF2bA'};
 if(Object.values(invites).some(x=>!/^https:\/\/discord\.gg\/[A-Za-z0-9-]+$/.test(x)))throw Error('Use HTTPS Discord invite links.');
 return {ids,ownerIds,invites,secret:env.MINECRAFT_BRIDGE_TOKEN,db:env.DATABASE_URL,token:env.DISCORD_TOKEN,dashboard:env.DASHBOARD_URL||''};
}
export const row=async(db,q,args=[])=> (await db.query(q,args)).rows[0];
export const rows=async(db,q,args=[])=> (await db.query(q,args)).rows;
export function embed(title,description,color=0x9466ed){return new EmbedBuilder().setTitle(title).setDescription(description).setColor(color).setFooter({text:'Module Bot • Module SMP'});}
export async function tx(db,key,fn){
 const c=await db.connect();
 try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key]);const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function initCore(db){
 await db.query(`
 CREATE TABLE IF NOT EXISTS mb_layout(guild text PRIMARY KEY,type text NOT NULL,config jsonb NOT NULL DEFAULT '{}');
 CREATE TABLE IF NOT EXISTS mb_staff(user_id text PRIMARY KEY,rank text NOT NULL,active boolean NOT NULL DEFAULT true,rank_since timestamptz NOT NULL DEFAULT now(),strikes integer NOT NULL DEFAULT 0,streak integer NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mb_access(user_id text PRIMARY KEY,smp boolean NOT NULL DEFAULT false);
 CREATE TABLE IF NOT EXISTS mb_apps(id bigserial PRIMARY KEY,applicant text NOT NULL,kind text NOT NULL,answers jsonb NOT NULL,status text NOT NULL DEFAULT 'submitted',created timestamptz NOT NULL DEFAULT now(),queued_at timestamptz,reviewer text,reviewed_at timestamptz,ready_by text,ready_at timestamptz,final_by text,final_at timestamptz,reason text,ack_at timestamptz,pub_message text,interview_message text,dm_pending boolean NOT NULL DEFAULT false,dm_error boolean NOT NULL DEFAULT false);
 CREATE UNIQUE INDEX IF NOT EXISTS mb_one_application ON mb_apps(applicant) WHERE status IN ('submitted','queued','ready','accepted_pending_ack');
 CREATE UNIQUE INDEX IF NOT EXISTS mb_one_ready ON mb_apps((1)) WHERE status='ready';
 CREATE TABLE IF NOT EXISTS mb_events(id bigserial PRIMARY KEY,actor text NOT NULL,metric text NOT NULL,amount integer NOT NULL,source text NOT NULL UNIQUE,reason text,created timestamptz NOT NULL DEFAULT now());
 CREATE TABLE IF NOT EXISTS mb_quota_exempt(user_id text NOT NULL,week date NOT NULL,reason text NOT NULL,PRIMARY KEY(user_id,week));
 CREATE TABLE IF NOT EXISTS mb_quota_eval(user_id text NOT NULL,week date NOT NULL,rank text NOT NULL,targets jsonb NOT NULL,actual jsonb NOT NULL,outcome text NOT NULL,strikes int NOT NULL,streak int NOT NULL,PRIMARY KEY(user_id,week));
 CREATE TABLE IF NOT EXISTS mb_promotion(id bigserial PRIMARY KEY,user_id text NOT NULL,rank text NOT NULL,proposed text,kind text NOT NULL,status text NOT NULL DEFAULT 'pending',week date NOT NULL,message text,created timestamptz NOT NULL DEFAULT now());
 ALTER TABLE mb_promotion ADD COLUMN IF NOT EXISTS posted_status text;
 CREATE UNIQUE INDEX IF NOT EXISTS mb_one_proposal ON mb_promotion(user_id) WHERE status='pending';
 CREATE TABLE IF NOT EXISTS mb_eval_messages(user_id text PRIMARY KEY,message text NOT NULL,signature text NOT NULL);
 CREATE TABLE IF NOT EXISTS mb_play_minutes(user_id text NOT NULL,week date NOT NULL,ticks bigint NOT NULL DEFAULT 0,PRIMARY KEY(user_id,week));
 CREATE TABLE IF NOT EXISTS mb_sync_pending(user_id text PRIMARY KEY,requested timestamptz NOT NULL DEFAULT now());
 `);
}
export const guildType=(env,guild)=>Object.keys(env.ids).find(k=>env.ids[k]===guild);
export const isOwner=(env,user)=>env.ownerIds.includes(user);
export function requireOwner(env,i){if(!isOwner(env,i.user.id))throw Error('Only the configured Owner or Co-Owner may do that.');}
export const getLayout=async(db,guild)=> (await row(db,'SELECT config FROM mb_layout WHERE guild=$1',[guild]))?.config;
export const saveLayout=(db,guild,type,cfg)=>db.query('INSERT INTO mb_layout(guild,type,config) VALUES($1,$2,$3) ON CONFLICT(guild) DO UPDATE SET type=EXCLUDED.type,config=EXCLUDED.config',[guild,type,cfg]);
export const roleState=(db,user)=>row(db,'SELECT * FROM mb_staff WHERE user_id=$1 AND active=true',[user]);
export async function authorization(ctx,i,kind){
 if(isOwner(ctx.env,i.user.id))return true;
 const staff=await roleState(ctx.db,i.user.id);
 const cfg=await getLayout(ctx.db,i.guildId);
 if(!staff||!cfg?.roles?.[staff.rank]||!reviewRank(staff.rank,kind))return false;
 const m=await i.guild.members.fetch({user:i.user.id,force:true}).catch(()=>null);
 return !!m?.roles.cache.has(cfg.roles[staff.rank]);
}
export const enqueueSync=(db,user)=>db.query('INSERT INTO mb_sync_pending(user_id) VALUES($1) ON CONFLICT(user_id) DO UPDATE SET requested=now()',[user]);
export async function syncMember(ctx,guild,user){
 const type=guildType(ctx.env,guild.id),cfg=await getLayout(ctx.db,guild.id);if(!type||!cfg?.roles)return true;
 let member;try{member=await guild.members.fetch({user,force:true});}catch(e){if(e.code===10007)return true;throw e;}
 if(member.user.bot)return true;
 const st=await roleState(ctx.db,user),ac=await row(ctx.db,'SELECT smp FROM mb_access WHERE user_id=$1',[user]),app=await row(ctx.db,"SELECT kind FROM mb_apps WHERE applicant=$1 AND status IN ('queued','ready') ORDER BY queued_at,id LIMIT 1",[user]);
 const wanted=new Set();
 if(user===ctx.env.ownerIds[0])wanted.add('Owner');if(user===ctx.env.ownerIds[1])wanted.add('Co-Owner');
 if(type==='public')wanted.add('Community Member');
 if(st){wanted.add(st.rank);if(type==='interview'&&reviewRank(st.rank,'video'))wanted.add('Interviewer');}
 if(ac?.smp&&['public','private'].includes(type))wanted.add('SMP Member');
 if(type==='interview'&&app)wanted.add(['video','streamer'].includes(app.kind)?'SMP Applicant':'Staff Applicant');
 const liveRoles=await guild.roles.fetch();
 const botMember=await guild.members.fetchMe({force:true});
 const managed=layout[type].roles.filter(name=>name!=='Server Booster');
 const add=managed.filter(name=>wanted.has(name)&&(!liveRoles.has(cfg.roles[name])||!member.roles.cache.has(cfg.roles[name])));
 const remove=managed.filter(name=>cfg.roles[name]&&!wanted.has(name)&&liveRoles.has(cfg.roles[name])&&member.roles.cache.has(cfg.roles[name]));
 const issues=[];
 // Revoke outdated managed roles before granting replacements. Never replace unrelated roles.
 for(const [names,adding] of [[remove,false],[add,true]])for(const name of names){
  const role=liveRoles.get(cfg.roles[name]),problem=roleIssue(role,botMember,{adding});
  if(problem){issues.push(name+(role?' ('+role.id+')':'')+': '+problem);continue;}
  try{
   if(adding)await member.roles.add(role,'Module Bot authorized role sync');
   else await member.roles.remove(role,'Module Bot authorized role sync');
  }catch(e){issues.push(name+': Discord rejected '+(adding?'assignment':'removal')+' ('+(e.code||e.message)+')');}
 }
 if(issues.length)throw Error(issues.join('; '));
 return true;
}
export async function syncAll(ctx,user){
 const failures=[];
 for(const [type,id] of Object.entries(ctx.env.ids)){
  const guild=ctx.client.guilds.cache.get(id);
  if(!guild){failures.push(type+' ('+id+'): configured server is unavailable');continue;}
  try{await syncMember(ctx,guild,user);}catch(e){failures.push(type+' ('+guild.name+', '+id+'): '+(e.message||e.code));}
 }
 if(failures.length)throw Error(failures.join(' | '));
}
export async function diagnoseRoles(ctx,guild){
 const type=guildType(ctx.env,guild.id);
 const cfg=await getLayout(ctx.db,guild.id);
 const roles=await guild.roles.fetch(),me=await guild.members.fetchMe({force:true});
 const lines=['Server: '+type+' ('+guild.name+')','Bot highest role: '+describeRole(me.roles.highest),'Manage Roles: '+(me.permissions.has(P.ManageRoles)?'Yes':'No')];
 const blockers=adminRoleBlockers(roles.values(),ctx.client.user.id);
 lines.push('Administrator roles other than the bot integration: '+(blockers.length?blockers.map(describeRole).join(', '):'None'));
 if(!cfg)lines.push('Template has not been configured. Run /module setup.');
 else for(const name of layout[type].roles.filter(n=>n!=='Server Booster')){
  const role=roles.get(cfg.roles?.[name]),issue=roleIssue(role,me);
  if(issue)lines.push(name+(role?' ('+role.id+')':'')+': '+issue);
 }
 if(cfg&&lines.length===4)lines.push('All tracked roles are available and assignable.');
 return lines.join('\n');
}
export async function channelFor(ctx,type,name){
 const id=ctx.env.ids[type],cfg=await getLayout(ctx.db,id),g=ctx.client.guilds.cache.get(id);
 if(!g||!cfg?.channels?.[name])throw Error('Run /module setup in the '+type+' server first.');
 const ch=await g.channels.fetch(cfg.channels[name]);if(!ch||ch.guildId!==id)throw Error('Configured channel is missing: '+name);return ch;
}
