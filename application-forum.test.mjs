import test from 'node:test';
import assert from 'node:assert/strict';
import {appCommands} from './applications.mjs';
import {parseForumPost,taggedKind,forumStatus,forumPanelPayload} from './application-forum.mjs';
import {adminPanelCommand,staffPanelPayload} from './staff-panel.mjs';

test('forum commands and movable admin panel serialize to valid Discord commands',()=>{
 const group=appCommands()[0].toJSON().options.find(o=>o.name==='forum');
 assert.deepEqual(group.options.map(o=>o.name),['setup','disable','scan','submit']);
 assert.equal(adminPanelCommand().toJSON().options[0].options[0].name,'channel');
 const buttons=staffPanelPayload().components[0].toJSON().components;
 assert.deepEqual(buttons.map(b=>b.custom_id),['mb:form:helper','mb:form:partner']);
});
test('video forum template parses multiline and marked questions; consent explicit',()=>{
 const body='**Minecraft username:** Example123\nApplication video URL: https://example.com/video\nContent channel URL: https://example.com/creator\nWhy do you want to join?: I want to collaborate.\nMore detail.\nWhat videos would you make?: SMP videos.\nPublish accepted: Yes';
 const {answers,publicConsent}=parseForumPost('video',body);
 assert.equal(answers.ign,'Example123');assert.equal(answers.why,'I want to collaborate.\nMore detail.');assert.equal(publicConsent,true);
 assert.equal(parseForumPost('video',body.replace('Publish accepted: Yes','Publish accepted: No')).publicConsent,false);
});
test('streamer attachments can fill clip URL, missing answers still rejected',()=>{
 const body='Minecraft username: Example123\nStreaming channel URL: https://example.com/stream\nVOD or clip URL:\nStreaming schedule: Weekly\nWhy do you want to join?: Community';
 const parsed=parseForumPost('streamer',body,[{contentType:'video/mp4',url:'https://example.com/clip.mp4'}]);
 assert.equal(parsed.answers.clip,'https://example.com/clip.mp4');
 assert.throws(()=>parseForumPost('streamer',body),/valid accessible link|Invalid VOD/);
});
test('forum tags and status mapping reject ambiguous types',()=>{
 const ids={video:'1',streamer:'2'};
 assert.equal(taggedKind(['1','3'],ids),'video');assert.throws(()=>taggedKind(['1','2'],ids));assert.throws(()=>taggedKind([],ids));
 assert.equal(forumStatus('ready'),'queued');assert.equal(forumStatus('accepted_pending_ack'),'accepted');assert.equal(forumStatus('denied'),'denied');
});
test('SMP panel becomes an informational forum link, no legacy buttons',async()=>{
 const db={query:async()=>({rows:[{channel:'123'}]})};
 const p=await forumPanelPayload(db,'pub');
 assert.equal(p.components.length,0);assert.match(p.embeds[0].toJSON().description,/<#123>/);
});
