import {SlashCommandBuilder,ChannelType as C,PermissionFlagsBits as P,ActionRowBuilder,ButtonBuilder,ButtonStyle} from 'discord.js';
import {getLayout,saveLayout,requireOwner,embed,quiet,eph} from './core.mjs';
export const adminPanelCommand=()=>new SlashCommandBuilder().setName('admin').setDescription('Manage the staff application panel').setDMPermission(false)
 .addSubcommand(s=>s.setName('panel').setDescription('Post the staff application panel in a selected channel (ownership)').addChannelOption(o=>o.setName('channel').setDescription('Public staff application channel').addChannelTypes(C.GuildText,C.GuildAnnouncement).setRequired(true)));
export const staffPanelPayload=()=>({embeds:[embed('🛡 Staff Applications','Apply for Helper or Partner Manager. Helper is the moderation entry rank. If accepted and public announcements are configured, your submitted answers may be published publicly.')],components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('mb:form:helper').setLabel('Apply for Helper').setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId('mb:form:partner').setLabel('Apply for Partner Manager').setStyle(ButtonStyle.Success))],allowedMentions:quiet});
export async function postStaffPanel(ctx,guild,cfg,channelId=cfg.staffPanelChannel??cfg.channels.apply){
 const ch=await guild.channels.fetch(channelId,{force:true});
 if(!ch||ch.guildId!==ctx.env.ids.public||![C.GuildText,C.GuildAnnouncement].includes(ch.type)||ch.id===cfg.channels['application-review'])throw Error('Select a public text or announcement channel.');
 const roles=await guild.roles.fetch(),me=await guild.members.fetchMe({force:true});
 if(![roles.get(guild.id),roles.get(cfg.roles?.['Community Member'])].some(r=>r&&ch.permissionsFor(r)?.has(P.ViewChannel)))throw Error('The selected channel must be visible to the community.');
 if(!ch.permissionsFor(me)?.has(P.ViewChannel|P.SendMessages|P.EmbedLinks))throw Error('Module Bot needs View Channel, Send Messages and Embed Links.');
 const oldId=cfg.staffPanelChannel??cfg.channels.apply,oldMessage=cfg.messages?.['apply-staff'];
 let old=null;
 if(oldMessage){try{const oldCh=await guild.channels.fetch(oldId);old=await oldCh?.messages.fetch(oldMessage);}catch(e){if(![10003,10008].includes(e.code))console.error('Previous staff panel lookup',e.code||e.message);}}
 let m;
 if(old?.author.id===ctx.client.user.id&&oldId===channelId)m=await old.edit(staffPanelPayload());
 else m=await ch.send(staffPanelPayload());
 cfg.messages??={};cfg.messages['apply-staff']=m.id;cfg.staffPanelChannel=ch.id;
 await saveLayout(ctx.db,guild.id,'public',cfg);
 if(old&&old.id!==m.id&&old.author.id===ctx.client.user.id)await old.edit({embeds:[embed('Staff Applications','The active staff application panel has moved to <#'+ch.id+'>.')],components:[],allowedMentions:quiet}).catch(e=>console.error('Previous staff panel disable',e.code||e.message));
 return m;
}
export async function handleAdminPanel(ctx,i){
 if(!i.isChatInputCommand()||i.commandName!=='admin')return false;
 requireOwner(ctx.env,i);
 if(i.guildId!==ctx.env.ids.public)throw Error('Post staff application panels in the public server.');
 await i.deferReply({flags:eph});
 const cfg=await getLayout(ctx.db,i.guildId);if(!cfg)throw Error('Run /module setup first.');
 const ch=i.options.getChannel('channel',true);
 await postStaffPanel(ctx,i.guild,cfg,ch.id);await i.editReply({content:'Staff application panel posted in <#'+ch.id+'>. Helper and Partner Manager applications are available.',allowedMentions:quiet});return true;
}
