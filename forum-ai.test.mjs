import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewForumPost,forumReviewFields} from './forum-ai.mjs';
const local={env:{}};
const aiEnv={FORUM_AI_BASE_URL:'https://example.com/v1',FORUM_AI_API_KEY:'test',FORUM_AI_MODEL:'text',FORUM_AI_VISION_MODEL:'vision'};
const image={url:'https://cdn.discordapp.com/attachments/123/456/analytics.png',contentType:'image/png'};
const paragraph='I enjoy building and storytelling with friends and would love to make collaborative streams on Module.';
const mock=data=>async()=>({ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(data)}}]})});
test('freeform video application only needs username and video URL',async()=>{
 const p=await reviewForumPost('video',{title:'Video application',content:'Nox1ous_ https://youtu.be/abc'},local);
 assert.equal(p.answers.ign,'Nox1ous_');assert.equal(p.answers.video,'https://youtu.be/abc');
 assert.deepEqual(forumReviewFields({kind:'video',answers:p.answers}).map(x=>x.name),['Minecraft username','Video URL','Completeness check']);
});
test('Minecraft username can be in prose and consent stays optional',async()=>{
 const p=await reviewForumPost('video',{content:'My Minecraft username is Example123. Here is my video https://example.org/my-entry\nPublish accepted: Yes'},local);
 assert.equal(p.answers.ign,'Example123');assert.equal(p.publicConsent,true);
});
test('streamer text analytics requires no username or channel URL',async()=>{
 const p=await reviewForumPost('streamer',{content:paragraph+'\n\nAverage viewers: 3, followers: 20'},local);
 assert.equal(p.answers.paragraph,paragraph);assert.match(p.answers.analytics,/Average viewers/);assert.equal(p.answers.ign,undefined);
});
test('streamer screenshot evidence is flagged, not presumed verified',async()=>{
 const p=await reviewForumPost('streamer',{content:paragraph,attachments:[image]},local);
 assert.deepEqual(p.answers.analytics_images,[image.url]);assert.match(p.answers.review_note,/staff must verify/);
 await assert.rejects(reviewForumPost('streamer',{content:paragraph},local),/channel analytics/);
});
test('model selects grounded evidence, never invents a missing field',async()=>{
 const p=await reviewForumPost('video',{content:'I play as Example123 and made this for you https://example.org/my-entry'},{env:aiEnv,fetcher:mock({ign:'Example123',video:'https://example.org/my-entry'})});
 assert.equal(p.answers.ign,'Example123');assert.match(p.answers.review_note,/AI-assisted/);
 await assert.rejects(reviewForumPost('video',{content:'hello'},{env:aiEnv,fetcher:mock({ign:'Fake123',video:'https://fake.example/video'})}),/Minecraft username/);
});
test('vision model sees only Discord image URLs and confirms candidate screenshot',async()=>{
 const p=await reviewForumPost('streamer',{content:paragraph,attachments:[image,{...image,url:'https://external.example/photo.png'}]},{env:aiEnv,fetcher:async(url,opts)=>{
  assert.equal(url,'https://example.com/v1/chat/completions');
  const body=JSON.parse(opts.body);assert.equal(body.model,'vision');assert.equal(body.messages[1].content.length,2);
  return mock({paragraph,image_indices:[0,1,999]} )();
 }});
 assert.deepEqual(p.answers.analytics_images,[image.url]);assert.match(p.answers.review_note,/AI identified possible/);
});
test('provider failure still allows valid local application',async()=>{
 const p=await reviewForumPost('video',{content:'IGN: Example123\nhttps://youtu.be/abc'},{env:aiEnv,fetcher:async()=>{throw Error('offline')}});
 assert.match(p.answers.review_note,/AI unavailable/);
});
