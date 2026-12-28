export const ranks=['Helper','Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'];
export const staffRanks=['Partner Manager',...ranks];
export const owners=['Owner','Co-Owner'];
export const roles=[...owners,...[...ranks].reverse(),'Partner Manager','SMP Member','Server Booster','Community Member','SMP Applicant','Staff Applicant','Interviewer'];
export const colors={'Owner':0xffd700,'Co-Owner':0x8b5cf6,'Head Administrator':0xdc2626,'Administrator':0xf97316,'Trial Administrator':0xeab308,'Moderator':0x3b82f6,'Trial Moderator':0x7dd3fc,'Helper':0x22c55e,'Partner Manager':0x14b8a6,'SMP Member':0xa855f7,'Server Booster':0xf472b6,'Community Member':0x22c55e,'SMP Applicant':0xa855f7,'Staff Applicant':0x3b82f6,'Interviewer':0x6366f1};
export const layout={
 public:{roles:[...owners,...[...ranks].reverse(),'Partner Manager','SMP Member','Community Member'],areas:[
 ['INFORMATION',[['welcome','public-read'],['rules','public-read'],['announcements','public-read']]],
 ['APPLICATIONS',[['application-requirements','public-read'],['apply','public-read'],['application-status','public-read']]],
 ['COMMUNITY',[['general','community-write'],['media','community-write'],['partnerships','partners-write'],['Public VC','community-voice',true]]],
 ['SUPPORT',[['open-ticket','public-read']]],
 ['APPLICATION REVIEW',[['application-review','review']]]
 ]},
 interview:{roles:[...owners,...[...ranks].reverse(),'Partner Manager','Interviewer','SMP Applicant','Staff Applicant'],areas:[
 ['WELCOME',[['welcome','interview-read'],['interview-information','interview-read'],['rules','interview-read']]],
 ['INTERVIEWS',[['interview-access','interview-read'],['Interview Waiting Room','waiting',true],['Current Interview','current',true]]],
 ['RECORDS',[['application-records','review']]]
 ]},
 staff:{roles:[...owners,...[...ranks].reverse(),'Partner Manager'],areas:[
 ['INFORMATION',[['welcome','staff-read'],['staff-rules','staff-read'],['staff-responsibilities','staff-read'],['quotas','staff-read']]],
 ['STAFF',[['staff-announcements','staff-read'],['staff-chat','staff-write'],['staff-reports','staff-write'],['Staff VC','staff-voice',true]]],
 ['MANAGEMENT',[['management-chat','management-write'],['staff-evaluations','ownership'],['promotions-demotions','ownership'],['Management VC','ownership-voice',true]]]
 ]},
 private:{roles:[...owners,...[...ranks].reverse(),'Partner Manager','SMP Member'],areas:[
 ['INFORMATION',[['announcements','private-read'],['information','private-read'],['whitelist','private-write']]],
 ['SMP',[['events','private-read'],['kits','private-read'],['recipes','private-read'],['polls','private-read'],['inactivity-excuses','private-write']]],
 ['COMMUNITY',[['general','private-write'],['General VC','private-voice',true]]]
 ]}
};
export const forms={
 video:{label:'Video',group:'smp',fields:[['ign','Minecraft username','Exact Java username'],['video','Application video URL','Public or unlisted video URL'],['channel','Content channel URL','Your YouTube channel'],['why','Why do you want to join?','Your motivations and contribution'],['plans','What videos would you make?','Content ideas and activity']]},
 streamer:{label:'Streamer',group:'smp',fields:[['ign','Minecraft username','Exact Java username'],['stream','Streaming channel URL','Twitch, YouTube or streaming channel'],['clip','VOD or clip URL','Recent streaming example'],['schedule','Streaming schedule','When and how often?'],['why','Why do you want to join?','Your goals and contribution']]},
 helper:{label:'Helper',group:'staff',role:'Helper',fields:[['why','Why do you want to be a Helper?','Motivation'],['experience','Relevant experience','Discord or Minecraft experience'],['availability','Weekly availability','Expected activity'],['scenario','How would you help a confused member?','Your approach'],['strength','What makes you a good Helper?','Skills and qualities']]},
 partner:{label:'Partner Manager',group:'staff',role:'Partner Manager',fields:[['why','Why do you want this position?','Motivation'],['experience','Partnership experience','Relevant experience'],['availability','Weekly availability','Expected activity'],['scenario','How would you find suitable partners?','Your approach'],['strength','What makes a good partnership?','Your criteria']]}
};
export const questions=[
'Why do you want to join Module SMP?','What makes you stand out from other applicants?','What previous SMP experience do you have?','What are your goals for this season?','How would you contribute to the community?','What type of content do you plan to create?','How often do you plan to upload or stream?','What is your first content idea for Module SMP?','How would you make your content unique?','Are you willing to collaborate with other creators?','How would you create engaging content during quieter periods?','What would you do if a recording or stream went wrong?','How would you react if another player killed you?','What would you do if your teammate betrayed you?','How would you handle a conflict between yourself and another player?','What would you do if you discovered an exploitable bug?','How would you handle losing progress or valuable items?','How would you separate in-game rivalry from personal conflicts?','How active can you realistically be throughout the season?','Why should we choose you as a Module SMP member?'];
export const helperQuestions=['Why do you want to help Module SMP?','How would you welcome a new member?','How would you explain an application requirement?','How do you handle an angry member?','What if a member asks you to bypass a rule?','How would you respond to an unclear report?','When would you escalate a ticket?','How do you protect private information?','How would you handle conflicting staff instructions?','How do you stay unbiased?','How would you manage several support requests?','What if you made a mistake?','How do you handle feedback?','How much time can you commit?','Why should we trust you as a Helper?'];
export const partnerQuestions=['Why do you want to manage partnerships?','What makes a suitable partner community?','How would you contact a server owner?','How do you evaluate a partnership request?','How would you handle a rejected request?','What if a partner deletes our advertisement?','How would you track existing partnerships?','How do you avoid spam?','What would you do if a server has misleading statistics?','How would you resolve a partnership dispute?','How would you communicate requirements?','How do you manage your weekly targets?','How would you protect private staff information?','How do you handle feedback?','Why should we trust you as a Partner Manager?'];
export const formValid=(kind,answers)=>{
 if(!Object.hasOwn(forms,kind))throw Error('Unknown application type.');
 for(const [id,label] of forms[kind].fields){
  const v=answers[id];if(typeof v!=='string'||!v.trim()||v.length>700)throw Error('Invalid '+label);
  if(['video','channel','stream','clip'].includes(id)){let u;try{u=new URL(v);}catch{}if(!u||!['https:','http:'].includes(u.protocol)||!u.hostname||u.username||u.password)throw Error('Use a valid accessible link for '+label);}
 }
 if(forms[kind].group==='smp'&&!/^[A-Za-z0-9_]{3,16}$/.test(answers.ign))throw Error('Enter an exact Minecraft Java username.');
 return true;
};
export const reviewRank=(rank,kind)=>forms[kind]?.group==='staff'?['Administrator','Head Administrator'].includes(rank):['Trial Moderator','Moderator','Trial Administrator','Administrator','Head Administrator'].includes(rank);
export const nextRank=(rank)=>ranks[ranks.indexOf(rank)+1]&&ranks.includes(rank)?ranks[ranks.indexOf(rank)+1]:null;
export const lowerRank=rank=>ranks[ranks.indexOf(rank)-1]??null;
export const metrics={partnerships:'Successful partnerships',contacts:'Partner contacts',helps:'Members assisted',tickets:'Tickets handled',training:'Training sessions / tasks',minutes:'Minecraft activity (minutes)',reviews:'Applications reviewed',interviews:'Interviews conducted',staff_interviews:'Staff interviews',escalations:'Escalated reports',evaluations:'Staff evaluations',appeals:'Staff reports reviewed',meeting:'Staff meeting',report:'Management report',recommendation:'Promotion/demotion review',recruitment:'Recruitment / training oversight',partner_review:'Assigned partner requests reviewed'};
export const targets={
 'Partner Manager':{partnerships:5,contacts:10,partner_review:1},
 Helper:{helps:5,tickets:3,training:1,minutes:180},
 'Trial Moderator':{reviews:5,interviews:2,tickets:3,minutes:300},
 Moderator:{reviews:8,interviews:3,tickets:5,minutes:420,training:1},
 'Trial Administrator':{reviews:5,staff_interviews:2,escalations:3,evaluations:1,minutes:300},
 Administrator:{reviews:5,interviews:3,escalations:3,evaluations:2,training:1,minutes:300},
 'Head Administrator':{evaluations:1,appeals:1,meeting:1,report:1,recommendation:1,recruitment:1}
};
export function quotaOutcome(target,actual,{exempt=false,started=false,strikes=0,streak=0}={}){
 if(exempt||started)return {outcome:'exempt',strikes,streak};
 const met=Object.entries(target).every(([k,v])=>(actual[k]??0)>=v);
 return met?{outcome:'met',strikes,streak:streak+1}:{outcome:'missed',strikes:strikes+1,streak:0};
}
