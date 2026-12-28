// Pure permission decisions: inspect the actual bitfield and a freshly fetched role list.
export const ADMIN_BIT=8n;
export const VIEW_BIT=1024n;
export const MANAGE_ROLES_BIT=1n<<28n;
export const hasBit=(permissions,bit)=>Boolean(BigInt(permissions?.bitfield??permissions??0)&bit);
export const adminRoleBlockers=(roles,botUserId)=>
 [...roles].filter(r=>hasBit(r.permissions,ADMIN_BIT)&&!(r.managed&&r.tags?.botId===botUserId));
export function roleIssue(role,botMember,{adding=true}={}){
 if(!role)return 'tracked role is missing; rerun /module setup in this server';
 if(role.managed)return 'role is managed by Discord or another integration';
 if(adding&&hasBit(role.permissions,ADMIN_BIT))return 'Administrator is enabled on this role';
 if(!botMember.permissions.has(MANAGE_ROLES_BIT))return 'Module Bot lacks Manage Roles';
 if(botMember.roles.highest.comparePositionTo(role)<=0)return 'role is at or above Module Bot’s highest role ('+botMember.roles.highest.name+')';
 return null;
}
export const describeRole=r=>r.name+' ('+r.id+')';
