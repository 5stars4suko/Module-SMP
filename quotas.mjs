import {adminRoleBlockers,describeRole,hasBit,VIEW_BIT} from './role-policy.mjs';
import {SlashCommandBuilder,ActionRowBuilder,ButtonBuilder,ButtonStyle,PermissionFlagsBits as P} from 'discord.js';
import {targets,metrics,nextRank,lowerRank,quotaOutcome,colors,staffRanks} from './policy.mjs';
import {row,rows,tx,embed,quiet,eph,requireOwner,channelFor,getLayout,enqueueSync,isOwner} from './core.mjs';
import {randomUUID,createHash} from 'node:crypto';
const tz='America/Chicago';
const weekSQL="date_trunc('week',now() AT TIME ZONE 'America/Chicago')::date";
const weekNow=async db=>(await row(db,"SELECT ("+weekSQL+")::text AS week")).week;
const bounds="created >= ($2::date::timestamp AT TIME ZONE 'America/Chicago') AND created < (($2::date+7)::timestamp AT TIME ZONE 'America/Chicago')";
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function quotaCommands(){
 const rankChoices=Object.keys(targets).map(value=>({name:value,value}));
 return [
  new SlashCommandBuilder().setName('quota').setDescription('Ownership-only weekly staff evaluations').setDMPermission(false)
   .addSubcommand(s=>s.setName('view').setDescription('View current weekly staff progress').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)))
   .addSubcommand(s=>s.setName('adjust').setDescription('Record or correct a verified staff task').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)).addStringOption(o=>o.setName('metric').setDescription('Quota item').setRequired(true).addChoices(...Object.entries(metrics).map(([value,name])=>({name,value})))).addIntegerOption(o=>o.setName('amount').setDescription('Credit or correction').setRequired(true).setMinValue(-1000).setMaxValue(1000)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(250)))
   .addSubcommand(s=>s.setName('history').setDescription('View previous weekly results').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)))
   .addSubcommand(s=>s.setName('exempt').setDescription('Exempt a staff member from a weekly quota').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(250)).addIntegerOption(o=>o.setName('weeks').setDescription('Number of weeks (including current week)').setMinValue(1).setMaxValue(12)))
   .addSubcommand(s=>s.setName('refresh').setDescription('Refresh private evaluation and decision embeds')),
  new SlashCommandBuilder().setName('staff').setDescription('Ownership-only staff membership and rank management').setDMPermission(false)
   .addSubcommand(s=>s.setName('enroll').setDescription('Enroll an existing authorized staff member').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)).addStringOption(o=>o.setName('rank').setDescription('Authorized staff rank').setRequired(true).addChoices(...rankChoices)))
   .addSubcommand(s=>s.setName('rank').setDescription('Promote or demote one rank manually').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)).addStringOption(o=>o.setName('action').setDescription('Rank action').setRequired(true).addChoices({name:'Promote',value:'promote'},{name:'Demote',value:'demote'})).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(250)))
   .addSubcommand(s=>s.setName('remove').setDescription('Remove staff authorization (individual)').addUserOption(o=>o.setName('member').setDescription('Staff member').setRequired(true)).addStringOption(o=>o.setName('confirm').setDescription('Type REMOVE').setRequired(true)).addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true).setMaxLength(250)))
 ];
}
export async function actualFor(db,user,week){
 const counts=await rows(db,'SELECT metric,sum(amount)::int AS amount FROM mb_events WHERE actor=$1 AND '+bounds+' GROUP BY metric',[user,week]);
 const actual=Object.fromEntries(counts.map(x=>[x.metric,x.amount]));
 const tk=await row(db,"SELECT count(*)::int AS n FROM pv_tickets WHERE closed_by=$1 AND status='closed' AND claimed_by IS NOT NULL AND closed>=($2::date::timestamp AT TIME ZONE 'America/Chicago') AND closed<(($2::date+7)::timestamp AT TIME ZONE 'America/Chicago')",[user,week]);
 const claims=await row(db,"SELECT count(*)::int AS n FROM pv_tickets WHERE claimed_by=$1 AND claimed_at>=($2::date::timestamp AT TIME ZONE 'America/Chicago') AND claimed_at<(($2::date+7)::timestamp AT TIME ZONE 'America/Chicago')",[user,week]);
 actual.tickets=(actual.tickets??0)+(tk?.n??0);actual.claims=Math.max(actual.claims??0,claims?.n??0);
 const play=await row(db,'SELECT ticks FROM mb_play_minutes WHERE user_id=$1 AND week=$2',[user,week]);
 actual.minutes=(actual.minutes??0)+Math.floor(Number(play?.ticks??0)/1200);
 return actual;
}
async function effectiveTargets(db,s){
 const t={...targets[s.rank]};
 // Only impose playtime on staff actually admitted/linked to the private SMP.
 const access=await row(db,'SELECT smp FROM mb_access WHERE user_id=$1',[s.user_id]);
 if(s.rank==='Helper'&&!access?.smp)delete t.minutes;
 return t;
}
function progress(s,actual,t,week,exempt){
 const lines=Object.entries(t).map(([k,v])=>{
  const n=Math.max(0,actual[k]??0),pct=Math.min(10,Math.floor(n/v*10));
  return '**'+metrics[k]+'** — '+(k==='minutes'?(n/60).toFixed(1)+'/'+v/60+'h':n+'/'+v)+'\n'+('▰'.repeat(pct)+'▱'.repeat(10-pct));
 });
 return embed(s.rank+' — Weekly evaluation','**Staff:** <@'+s.user_id+'>\n**Week:** '+week+' ('+tz+')\n**Strikes:** '+s.strikes+'/3\n**Successful weeks:** '+s.streak+'/3\n**Tickets claimed this week:** '+(actual.claims??0)+(exempt?'\n**Exempt:** '+exempt.reason:'')+'\n\n'+lines.join('\n\n'),colors[s.rank]??0x9466ed);
}
async function ownerChannel(ctx,name){
 const tracked=await channelFor(ctx,'staff',name);
 const ch=await tracked.guild.channels.fetch(tracked.id,{force:true});
 if(!ch||!isOwner(ctx.env,ch.guild.ownerId))throw Error('Staff server ownership is not configured.');
 // Fetch the authoritative role list. A deleted role may still appear in a stale cache.
 const freshRoles=await ch.guild.roles.fetch();
 const blockers=adminRoleBlockers(freshRoles.values(),ctx.client.user.id);
 if(blockers.length)throw Error('Staff evaluation privacy: Administrator is enabled on '+blockers.map(describeRole).join(', ')+'. Remove Administrator from those roles; only the bot integration role is exempt.');
 const allowed=new Set([ctx.client.user.id,...ctx.env.ownerIds]);
 if(ch.permissionsFor(ch.guild.roles.everyone)?.has(P.ViewChannel)||ch.permissionOverwrites.cache.some(o=>hasBit(o.allow,VIEW_BIT)&&!allowed.has(o.id)))throw Error('Ownership-only channel permissions need repair: '+name+'. Run /module setup in the staff guild.');
 return ch;
}
async function evaluateWeek(ctx,s,week){
 await tx(ctx.db,'module:quota:'+s.user_id,async c=>{
  const current=await row(c,'SELECT * FROM mb_staff WHERE user_id=$1 AND active=true FOR UPDATE',[s.user_id]);
  if(!current||current.rank!==s.rank||await row(c,'SELECT 1 FROM mb_quota_eval WHERE user_id=$1 AND week=$2',[s.user_id,week]))return;
  const start=(await row(c,"SELECT ($1::date::timestamp AT TIME ZONE 'America/Chicago') AS start",[week])).start;
  if(new Date(current.rank_since)>new Date(start))return; // first partial week is not scored.
  const t=await effectiveTargets(c,current),actual=await actualFor(c,s.user_id,week),exempt=await row(c,'SELECT reason FROM mb_quota_exempt WHERE user_id=$1 AND week=$2',[s.user_id,week]);
  // If telemetry/linking is missing, do not punish for data the bot cannot verify.
  let unavailable=false;
  if(t.minutes&&!await row(c,'SELECT 1 FROM mb_play_minutes WHERE user_id=$1 AND week=$2',[s.user_id,week])&&(actual.minutes??0)<t.minutes)unavailable=true;
  const result=quotaOutcome(t,actual,{exempt:!!exempt||unavailable,strikes:current.strikes,streak:current.streak});
  await c.query('INSERT INTO mb_quota_eval(user_id,week,rank,targets,actual,outcome,strikes,streak) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[s.user_id,week,current.rank,t,actual,result.outcome,result.strikes,result.streak]);
  if(result.outcome==='exempt')return;
  await c.query('UPDATE mb_staff SET strikes=$2,streak=$3 WHERE user_id=$1',[s.user_id,result.strikes,result.streak]);
  if(result.outcome==='missed')await c.query("UPDATE mb_promotion SET status='cancelled' WHERE user_id=$1 AND kind='promotion' AND status='pending'",[s.user_id]);
  if(result.strikes>=3){
   const lower=lowerRank(current.rank);
   if(lower){
    await c.query("UPDATE mb_promotion SET status='cancelled' WHERE user_id=$1 AND status='pending'",[s.user_id]);
    await c.query('UPDATE mb_staff SET rank=$2,rank_since=now(),strikes=0,streak=0 WHERE user_id=$1',[s.user_id,lower]);
    await c.query("INSERT INTO mb_promotion(user_id,rank,proposed,kind,status,week) VALUES($1,$2,$3,'demotion','applied',$4)",[s.user_id,current.rank,lower,week]);
    await enqueueSync(c,s.user_id);
   }else{
    // Entry-level staff have no lower rank; ownership must decide removal.
    await c.query("INSERT INTO mb_promotion(user_id,rank,proposed,kind,status,week) VALUES($1,$2,NULL,'entry-review','pending',$3) ON CONFLICT DO NOTHING",[s.user_id,current.rank,week]);
   }
  }else if(result.streak>=3&&nextRank(current.rank)){
   await c.query("INSERT INTO mb_promotion(user_id,rank,proposed,kind,status,week) VALUES($1,$2,$3,'promotion','pending',$4) ON CONFLICT DO NOTHING",[s.user_id,current.rank,nextRank(current.rank),week]);
  }
 });
}
async function rollover(ctx){
 const staff=await rows(ctx.db,'SELECT * FROM mb_staff WHERE active=true ORDER BY user_id');
 // Process completed, previously unscored weeks chronologically; cap downtime catch-up at 12 weeks.
 for(const s of staff){
  if(isOwner(ctx.env,s.user_id))continue;
  const periods=await rows(ctx.db,`SELECT d::date::text AS week FROM generate_series(GREATEST(date_trunc('week',$2::timestamptz AT TIME ZONE 'America/Chicago'),date_trunc('week',now() AT TIME ZONE 'America/Chicago')-interval '12 weeks'),date_trunc('week',now() AT TIME ZONE 'America/Chicago')-interval '1 week',interval '1 week') d WHERE NOT EXISTS(SELECT 1 FROM mb_quota_eval e WHERE e.user_id=$1 AND e.week=d::date) ORDER BY d`,[s.user_id,s.rank_since]);
  for(const p of periods)await evaluateWeek(ctx,s,p.week);
 }
}
async function evaluationEmbeds(ctx){
 const ch=await ownerChannel(ctx,'staff-evaluations'),week=await weekNow(ctx.db);
 for(const s of await rows(ctx.db,'SELECT * FROM mb_staff ORDER BY user_id')){
  if(isOwner(ctx.env,s.user_id))continue;
  const prior=await row(ctx.db,'SELECT * FROM mb_eval_messages WHERE user_id=$1',[s.user_id]);
  if(!s.active&&!prior)continue;
  const t=await effectiveTargets(ctx.db,s),actual=await actualFor(ctx.db,s.user_id,week),exempt=await row(ctx.db,'SELECT reason FROM mb_quota_exempt WHERE user_id=$1 AND week=$2',[s.user_id,week]);
  const sig=digest([s.rank,s.active,s.strikes,s.streak,t,actual,week,exempt]);
  if(prior?.signature===sig)continue;
  const payload={embeds:[s.active?progress(s,actual,t,week,exempt):embed('Former staff member','<@'+s.user_id+'> — Staff access removed.')],allowedMentions:quiet};
  let m=null;if(prior){try{m=await ch.messages.fetch(prior.message);}catch(e){if(e.code!==10008)throw e;}}
  if(m){if(m.author.id!==ctx.client.user.id)throw Error('Unexpected evaluation message owner.');await m.edit(payload);}else m=await ch.send(payload);
  await ctx.db.query('INSERT INTO mb_eval_messages(user_id,message,signature) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET message=EXCLUDED.message,signature=EXCLUDED.signature',[s.user_id,m.id,sig]);
 }
}
async function proposals(ctx){
 const ch=await ownerChannel(ctx,'promotions-demotions');
 for(const p of await rows(ctx.db,'SELECT * FROM mb_promotion ORDER BY id DESC LIMIT 100')){
  if(p.message&&p.posted_status===p.status)continue;
  const pending=p.status==='pending',remove=p.kind==='entry-review';
  const e=embed(p.kind==='promotion'?'Promotion recommendation':remove?'Ownership review — three strikes':'Staff demotion','Staff: <@'+p.user_id+'>\nPrevious rank: '+p.rank+'\nProposed rank: '+(p.proposed??'Remove entry-level staff')+'\nWeek: '+String(p.week).slice(0,10)+'\nStatus: '+p.status,p.kind==='promotion'?0x22c55e:0xdc2626);
  const buttons=pending?[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('mbquota:approve:'+p.id).setLabel(remove?'Approve Staff Removal':'Approve Promotion').setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId('mbquota:decline:'+p.id).setLabel('Decline').setStyle(ButtonStyle.Danger))]:[];
  if(p.message){const m=await ch.messages.fetch(p.message).catch(()=>null);if(m?.author.id===ctx.client.user.id){await m.edit({embeds:[e],components:buttons,allowedMentions:quiet});await ctx.db.query('UPDATE mb_promotion SET posted_status=$2 WHERE id=$1',[p.id,p.status]);continue;}}
  const m=await ch.send({content:pending?ctx.env.ownerIds.map(id=>'<@'+id+'>').join(' '):undefined,embeds:[e],components:buttons,allowedMentions:{parse:[],users:pending?ctx.env.ownerIds:[]}});
  await ctx.db.query('UPDATE mb_promotion SET message=$2,posted_status=$3 WHERE id=$1',[p.id,m.id,p.status]);
 }
}
let busy=false;
export async function quotaWorker(ctx){
 if(busy||!ctx.client.isReady())return;busy=true;
 try{if(!await getLayout(ctx.db,ctx.env.ids.staff))return;await rollover(ctx);await evaluationEmbeds(ctx);await proposals(ctx);}finally{busy=false;}
}
export async function handleQuota(ctx,i){
 const button=i.isButton()&&i.customId?.startsWith('mbquota:');
 if(!button&&!(i.isChatInputCommand()&&['quota','staff'].includes(i.commandName)))return false;
 requireOwner(ctx.env,i);if(i.guildId!==ctx.env.ids.staff)throw Error('Use ownership commands in the staff server.');
 await i.deferReply({flags:eph});
 if(button){
  const channel=await ownerChannel(ctx,'promotions-demotions'),[,action,id]=i.customId.split(':');
  if(i.channelId!==channel.id)throw Error('Invalid management channel.');
  await tx(ctx.db,'module:proposal:'+id,async c=>{
   const p=await row(c,"SELECT * FROM mb_promotion WHERE id::text=$1 AND status='pending' FOR UPDATE",[id]);if(!p||p.message!==i.message.id)throw Error('This decision is no longer pending.');
   const s=await row(c,'SELECT * FROM mb_staff WHERE user_id=$1 AND active=true FOR UPDATE',[p.user_id]);if(!s||s.rank!==p.rank)throw Error('Staff rank changed.');
   if(action==='approve'){
    if(p.kind==='promotion'){if(s.strikes>=3||s.streak<3||nextRank(s.rank)!==p.proposed)throw Error('Staff member is no longer eligible.');await c.query('UPDATE mb_staff SET rank=$2,rank_since=now(),streak=0 WHERE user_id=$1',[s.user_id,p.proposed]);}
    else if(p.kind==='entry-review'){await c.query('UPDATE mb_staff SET active=false,strikes=0,streak=0 WHERE user_id=$1',[s.user_id]);}
    else throw Error('Invalid decision.');
    await enqueueSync(c,s.user_id);await c.query("UPDATE mb_promotion SET status='approved' WHERE id=$1",[p.id]);
   }else if(action==='decline'){await c.query("UPDATE mb_promotion SET status='declined' WHERE id=$1",[p.id]);if(p.kind==='promotion')await c.query('UPDATE mb_staff SET streak=0 WHERE user_id=$1',[s.user_id]);}
   else throw Error('Invalid decision.');
  });await i.message.edit({components:[]}).catch(()=>{});await i.editReply('Decision recorded. Role synchronization will retry if needed.');return true;
 }
 const sub=i.options.getSubcommand(),user=i.options.getUser('member')?.id;
 if(user&&isOwner(ctx.env,user))throw Error('Ownership is exempt and cannot be modified.');
 if(i.commandName==='staff'){
  await tx(ctx.db,'module:quota:'+user,async c=>{
   const s=await row(c,'SELECT * FROM mb_staff WHERE user_id=$1 FOR UPDATE',[user]);
   if(sub==='enroll'){
    if(s?.active)throw Error('Already enrolled. Use /staff rank to change positions.');
    const rank=i.options.getString('rank',true);if(!staffRanks.includes(rank))throw Error('Invalid staff rank.');
    await c.query('INSERT INTO mb_staff(user_id,rank,active,rank_since) VALUES($1,$2,true,now()) ON CONFLICT(user_id) DO UPDATE SET rank=EXCLUDED.rank,active=true,rank_since=now(),strikes=0,streak=0',[user,rank]);
   }else{
    if(!s?.active)throw Error('Staff member not enrolled.');
    if(sub==='remove'){if(i.options.getString('confirm',true)!=='REMOVE')throw Error('Type REMOVE to confirm.');await c.query('UPDATE mb_staff SET active=false,strikes=0,streak=0 WHERE user_id=$1',[user]);}
    else{const action=i.options.getString('action',true),rank=action==='promote'?nextRank(s.rank):lowerRank(s.rank);if(!rank)throw Error('No rank in that direction.');
     await c.query('UPDATE mb_staff SET rank=$2,rank_since=now(),streak=0,strikes=CASE WHEN $3 THEN 0 ELSE strikes END WHERE user_id=$1',[user,rank,action==='demote']);}
   }
   await c.query("UPDATE mb_promotion SET status='cancelled' WHERE user_id=$1 AND status='pending'",[user]);await enqueueSync(c,user);
   await c.query('INSERT INTO mb_events(actor,metric,amount,source,reason) VALUES($1,$2,0,$3,$4)',[i.user.id,'staff-audit',randomUUID(),sub+' '+user+' '+(i.options.getString('reason')??'Owner enrollment')]);
  });await i.editReply('Staff change recorded. Module roles will synchronize across configured servers.');return true;
 }
 if(sub==='refresh'){await quotaWorker(ctx);return i.editReply('Evaluation refresh requested.').then(()=>true);}
 const s=await row(ctx.db,'SELECT * FROM mb_staff WHERE user_id=$1',[user]);if(!s)throw Error('Staff record not found.');
 const week=await weekNow(ctx.db);
 if(sub==='adjust'){
  const metric=i.options.getString('metric',true),amount=i.options.getInteger('amount',true);if(!Object.hasOwn(metrics,metric)||!amount)throw Error('Select a valid metric and nonzero adjustment.');
  await ctx.db.query('INSERT INTO mb_events(actor,metric,amount,source,reason) VALUES($1,$2,$3,$4,$5)',[user,metric,amount,'manual:'+randomUUID(),i.user.id+': '+i.options.getString('reason',true)]);await i.editReply('Quota correction recorded.');
 }else if(sub==='exempt'){
  const weeks=i.options.getInteger('weeks')??1;await ctx.db.query('INSERT INTO mb_quota_exempt(user_id,week,reason) SELECT $1,($2::date+n*7),$3 FROM generate_series(0,$4::int-1) n ON CONFLICT(user_id,week) DO UPDATE SET reason=EXCLUDED.reason',[user,week,i.options.getString('reason',true),weeks]);await i.editReply('Quota exemption saved.');
 }else if(sub==='history'){
  const saved=await rows(ctx.db,'SELECT week::text,rank,outcome,strikes,streak FROM mb_quota_eval WHERE user_id=$1 ORDER BY week DESC LIMIT 15',[user]);
  await i.editReply({content:saved.map(x=>x.week+' — '+x.rank+' — '+x.outcome+' — '+x.strikes+' strikes').join('\n')||'No completed evaluations.',allowedMentions:quiet});
 }else{
  const actual=await actualFor(ctx.db,user,week),t=await effectiveTargets(ctx.db,s),exempt=await row(ctx.db,'SELECT reason FROM mb_quota_exempt WHERE user_id=$1 AND week=$2',[user,week]);
  await i.editReply({embeds:[progress(s,actual,t,week,exempt)],allowedMentions:quiet});
 }return true;
}
