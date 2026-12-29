import {SlashCommandBuilder,ChannelType as C,PermissionFlagsBits as P,EmbedBuilder} from 'discord.js';
import {row,requireOwner,guildType,quiet,eph} from './core.mjs';

export const defaultWelcome='👋 Welcome to **{server}**, {member}! You are member **#{membercount}**. Enjoy your stay!';
export async function initWelcome(db){
 await db.query("CREATE TABLE IF NOT EXISTS mb_welcome(guild text PRIMARY KEY,channel text NOT NULL,message text NOT NULL,style text NOT NULL DEFAULT 'text')");
}
export const welcomeCommand=()=>new SlashCommandBuilder().setName('welcome').setDescription('Configure the welcome message for this server').setDMPermission(false)
 .addSubcommand(s=>s.setName('setup').setDescription('Configure the welcome channel and message (ownership)')
  .addChannelOption(o=>o.setName('channel').setDescription('Existing text or announcement channel').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true))
  .addStringOption(o=>o.setName('message').setDescription('Optional custom message; supports {member}, {username}, {server}, {membercount}').setMaxLength(1500))
  .addStringOption(o=>o.setName('style').setDescription('Choose text or an embed (default text)').addChoices({name:'Text',value:'text'},{name:'Embed',value:'embed'})))
 .addSubcommand(s=>s.setName('status').setDescription('Show current welcome settings privately (ownership)'))
 .addSubcommand(s=>s.setName('preview').setDescription('Preview the configured message privately (ownership)'))
 .addSubcommand(s=>s.setName('disable').setDescription('Disable welcome messages in this server (ownership)'));
export function renderWelcome(template,member,style='text',preview=false){
 const substitutions={
  member:'<@'+member.id+'>',
  username:member.user.username,
  server:member.guild.name,
  membercount:String(member.guild.memberCount)
 };
 const text=String(template).replace(/\{(member|username|server|membercount)\}/g,(_,key)=>substitutions[key]);
 if(!text.trim()||text.length>2000)throw Error('Welcome message must be between 1 and 2,000 characters after replacing placeholders.');
 const mentions=preview?quiet:{parse:[],users:[member.id],repliedUser:false};
 if(style==='embed'){
  const payload={embeds:[new EmbedBuilder().setColor(0x9466ed).setTitle('Welcome!').setDescription(text)],allowedMentions:mentions};
  if(String(template).includes('{member}'))payload.content=substitutions.member;
  return payload;
 }
 if(style!=='text')throw Error('Invalid welcome style.');
 return {content:text,allowedMentions:mentions};
}
async function validChannel(guild,id,style){
 const ch=await guild.channels.fetch(id,{force:true});
 if(!ch||ch.guildId!==guild.id||![C.GuildText,C.GuildAnnouncement].includes(ch.type))throw Error('Select an existing text or announcement channel in this server.');
 const me=await guild.members.fetchMe({force:true});
 const needed=P.ViewChannel|P.SendMessages|(style==='embed'?P.EmbedLinks:0n);
 if(!ch.permissionsFor(me)?.has(needed))throw Error('Module Bot needs View Channel, Send Messages'+(style==='embed'?' and Embed Links':'')+' in this channel.');
 return ch;
}
export async function handleWelcome(ctx,i){
 if(!i.isChatInputCommand()||i.commandName!=='welcome')return false;
 requireOwner(ctx.env,i);
 if(!guildType(ctx.env,i.guildId))throw Error('Use this command in a configured Module server.');
 const action=i.options.getSubcommand();
 await i.deferReply({flags:eph});
 if(action==='disable'){
  await ctx.db.query('DELETE FROM mb_welcome WHERE guild=$1',[i.guildId]);
  await i.editReply('Welcome messages are disabled in this server.');return true;
 }
 if(action==='setup'){
  const style=i.options.getString('style')??'text';
  const message=i.options.getString('message')?.trim()||defaultWelcome;
  if(!['text','embed'].includes(style))throw Error('Invalid welcome style.');
  renderWelcome(message,{id:'1'.repeat(22),user:{username:'x'.repeat(32)},guild:{name:'x'.repeat(100),memberCount:9999999999}},style,true);
  const channel=await validChannel(i.guild,i.options.getChannel('channel',true).id,style);
  await ctx.db.query('INSERT INTO mb_welcome(guild,channel,message,style) VALUES($1,$2,$3,$4) ON CONFLICT(guild) DO UPDATE SET channel=EXCLUDED.channel,message=EXCLUDED.message,style=EXCLUDED.style',[i.guildId,channel.id,message,style]);
  await i.editReply({content:'Welcome messages enabled in <#'+channel.id+'> ('+style+'). Use /welcome preview to see your message.',allowedMentions:quiet});return true;
 }
 const config=await row(ctx.db,'SELECT * FROM mb_welcome WHERE guild=$1',[i.guildId]);
 if(!config){await i.editReply('Welcome messages are disabled. Use /welcome setup to configure them.');return true;}
 if(action==='status'){
  await i.editReply({content:'**Welcome channel:** <#'+config.channel+'>\n**Style:** '+config.style+'\n**Message:**\n'+config.message,allowedMentions:quiet});return true;
 }
 if(action==='preview'){
  const member=await i.guild.members.fetch({user:i.user.id,force:true});
  await i.editReply(renderWelcome(config.message,member,config.style,true));return true;
 }
 throw Error('Unknown welcome command.');
}
export async function sendWelcome(ctx,member){
 if(!guildType(ctx.env,member.guild.id)||member.user.bot)return false;
 const config=await row(ctx.db,'SELECT * FROM mb_welcome WHERE guild=$1',[member.guild.id]);
 if(!config)return false;
 const ch=await validChannel(member.guild,config.channel,config.style);
 await ch.send(renderWelcome(config.message,member,config.style));return true;
}
