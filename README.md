# Module Bot 1.0.10

A fresh Node.js 22 / discord.js / PostgreSQL bot, designed for four specifically configured Module SMP Discord servers. One application, one Railway service, one PostgreSQL database. No legacy template or destructive reset command. No automatic import of old Star Guard data.

## 1. Discord Developer Portal
* Name the application and bot **Module Bot**. Discord manages its integration role name.
* In Bot, enable **Server Members Intent** and **Message Content Intent** (for whitelist-channel messages).
* Invite the new bot into all four servers with the scopes `bot` and `applications.commands`. Grant Manage Roles, Manage Channels, View Channels, Read Message History, Send Messages, Embed Links, Attach Files, Manage Messages, Connect, Speak, Video, Move Members, Moderate Members, Kick Members, Ban Members. The server owner must place the bot integration role above its managed staff and member roles. Administrator is not required for the bot.
* For ownership-only evaluation privacy, do not grant Administrator to other roles in the staff guild, including other bots. Discord's server owner always has access; the actual guild owner must be one of the two configured owner accounts. The bot checks privacy before posting evaluations.
* Both configured ownership accounts should join all four guilds before setup. Enable Discord Developer Mode (User Settings → Advanced), then copy each server's ID and both owner user IDs.

## 2. GitHub / Railway
Extract the ZIP and upload its **contents** to the root of your GitHub repository, including package.json, all .mjs files, and .env.example. Do not upload a real .env file, token, or database credential.

In Railway create a project, add a PostgreSQL service, and deploy the GitHub repository as a service. Use one replica and Node.js 22+. Start command: `npm start`. Set the following service variables (not the Postgres service variables):

```dotenv
DISCORD_TOKEN=your_new_bot_token
DATABASE_URL=${{Postgres.DATABASE_URL}}
PUBLIC_GUILD_ID=your_public_server_id
INTERVIEW_GUILD_ID=your_interview_server_id
STAFF_GUILD_ID=your_staff_server_id
PRIVATE_GUILD_ID=your_private_smp_server_id
OWNER_ID=your_discord_user_id
CO_OWNER_ID=your_co_owners_user_id
MINECRAFT_BRIDGE_TOKEN=your_64_character_lowercase_hex_secret
WHITELIST_CHANNEL_ENABLED=true
INTERVIEW_INVITE=https://discord.gg/xnPkd6yr9
PRIVATE_INVITE=https://discord.gg/yg6T4SnD9D
STAFF_INVITE=https://discord.gg/MjYmaF2bA
```

If the database service is named differently, use its actual reference. The bridge token can be generated with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` or PowerShell:
```powershell
$b = New-Object byte[] 32
$r = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$r.GetBytes($b); $r.Dispose()
[BitConverter]::ToString($b).Replace('-', '').ToLowerInvariant()
```

Optional Minecraft dashboard: generate the service's public domain under Railway Networking. Set `DASHBOARD_URL=https://YOUR-DOMAIN.up.railway.app`, `DISCORD_CLIENT_ID` (application ID), and `DISCORD_CLIENT_SECRET` (OAuth2 client secret, not bot token). Add `https://YOUR-DOMAIN.up.railway.app/callback` as a redirect in the Developer Portal OAuth2 settings. The URL must include HTTPS. Railway supplies PORT; the app defaults to 3000. Dashboard access is ownership-only and covers Minecraft monitoring/whitelist, not the old full Star Guard public settings dashboard.

## 3. First setup
With the actual server owner (who must be OWNER_ID or CO_OWNER_ID), run `/module setup confirm:SETUP` in each guild, in this order: Staff → Interview → Public → Private. The bot creates only its own designated channels and roles, tracks their IDs, and refreshes those assets on rerun; it does not delete or repurpose previous unrelated channels. Use empty servers where possible; review existing roles and permissions before inviting members. Stop the old bot from processing applications and whitelist jobs. All four templates must be ready for cross-server workflows. Re-run setup if partially interrupted; do not run setup while an interview is active.

Public: video and streamer SMP forms, Helper and Partner Manager staff forms, requirements, merged rules, application status, partnerships, public VC, tickets and restricted review records. No written or creator applications.
Interview: read-only applicant text channels, a silent waiting room (no speaking/video), two-person Current Interview, restricted application records, FIFO order. Staff use Ready for Interview, then `/interview move` to move the current applicant, `/interview questions` for the voice interview guide, then Accept/Deny. Denial requires a reason. Applicant DMs may fail if the recipient blocks DMs; `/application status` and `/application acknowledge` in the public server provide a recovery path. Applicants acknowledge rules before role access. Staff go to the staff invite, SMP applicants to the private invite.
Staff: responsibilities, quotas, management, ownership-only evaluation and promotion/demotion records. Every enrolled non-owner staff member gets one refreshed evaluation embed. Staff ranks: Partner Manager (separate track), Helper → Trial Moderator → Moderator → Trial Administrator → Administrator → Head Administrator. Owners are exempt.
Private: announcements, information, events, kits, whitelist, recipes, polls, inactivity-excuses, general, General VC. SMP members only type in general, inactivity-excuses, and whitelist (and use General VC). No staff chat channels outside the staff guild.

## 4. Staff and quota operation
Use `/staff enroll member rank` in the staff guild for already-approved existing staff. Use `/module admit member confirm:ADMIT` for already-approved existing SMP members; `/module sync member` queues access refresh. The bot only manages roles it created; manually review or retire legacy roles. New successful applications create access records automatically after rule acknowledgment. Users joining a configured guild or running `/module access` can refresh authorized roles. Owner/Co-Owner access uses exact configured IDs, not role names.

Ticket claim and transfer assignments are logged, and completed tickets, application reviews, interviews and linked Minecraft playtime contribute to weekly evaluations. Duties that cannot be objectively read from Discord or the Minecraft bridge, such as training, meetings, partnerships, reports, and escalations, are owner-recorded via `/quota adjust`. Use `/quota exempt` for excused absences, and `/quota view`, `/quota history`, `/quota refresh` to inspect. Weeks roll over Monday in America/Chicago. First partial weeks and unavailable playtime signals are exempted as appropriate. Three consecutive successful evaluated weeks triggers a promotion proposal for ownership approval; promotion preserves strikes. A missed week adds one strike and resets the streak. Three strikes trigger a one-rank demotion and reset strikes. For entry-level and separate Partner Manager ranks, ownership receives a removal proposal instead of automatic removal. No quotas for punishments.

## 5. Minecraft bridge
Keep the existing Star Guard Private Paper bridge plugin (protocol compatible) or build the included source with Maven using a JDK appropriate for your Paper version. The plugin still has the old StarGuardPrivateBridge name. Do not run two bridge copies. Generate the Railway public domain and update the installed bridge plugin's config.yml:
```yaml
bridge-url: "https://YOUR-DOMAIN.up.railway.app/minecraft/bridge"
bridge-token: "SAME_64_CHARACTER_MINECRAFT_BRIDGE_TOKEN"
heartbeat-seconds: 20
```
Restart Minecraft. In the private Discord run `/minecraft status` to check the heartbeat. `/minecraft link` gives a one-time code to enter in-game using `/starlink CODE`. `/minecraft stats` displays linked statistics. Members can post their exact Java username in the managed whitelist channel; the bot queues a request and only confirms after the game server verifies the change. The database starts fresh, so old links must be created again. Existing actual Minecraft whitelist entries are not deleted.

## 6. Other commands
`/application open` and `/application close` (ownership, public), `/application status`, `/application acknowledge`, `/interview queue`, `/interview move`, `/interview questions`, `/panel channel content` (ownership), `/dashboard` (configured web URL), `/moderation warn|timeout|kick|ban` (individual actions with permission checks), `/ticket transfer` (claimant/ownership). Support tickets are created from the public panel and closed as read-only archives. Content for kits, recipes, server mods and server-specific announcements can be posted with /panel.

## Verification and scope
Run `npm run check` and `npm test`. These cover syntax and pure policy/permission checks, not a live four-guild Discord or PostgreSQL deployment. Test first in empty or controlled guilds, using separate applicant and staff test accounts. Start with form submission, denial, FIFO interview, voice permissions, acknowledgment, role synchronization, quota privacy, and Minecraft heartbeat. The bot is purpose-built for the agreed Module setup; it does not reproduce all legacy Star Guard commands, templates, or dashboards.


## Role synchronization troubleshooting (1.0.1)
Run /module diagnose as configured ownership in each affected guild. It lists the bot's actual highest role, Manage Roles availability, exact live Administrator roles (name and ID), and tracked roles that cannot be assigned. Failed synchronization in one guild no longer prevents other guilds from completing. The worker retries failed guilds and rotates pending users. It never silently grants Administrator or changes role hierarchy. If a tracked role was removed, rerun /module setup in that guild after correcting hierarchy; it creates a replacement only for missing managed assets. Staff evaluation privacy checks use freshly fetched roles, and report exact blockers; only the actual Module Bot integration role is exempt. Use the same Railway database and variables when upgrading; do not re-enroll staff.


## Permission audit (1.0.2)
Run /permission check in any configured server as the configured Owner or Co-Owner. Select scope: All four servers to audit the full Module network. An ephemeral summary and a readable text report identify drift in managed role permission bits, role hierarchy, missing roles/channels, channel and category overwrites, the interview user limit, elevated unmanaged roles, and actual per-role typing and voice access. The audit does not modify anything, compare individual members with combined roles, or audit dynamic ticket channels. It compares the existing template as designed, not new permissions that have not been approved. Keep the same Railway variables and database when upgrading.


## Permission repair (1.0.3)
Run /permission check first, then /permission fix confirm:FIX in one configured guild or /permission fix confirm:FIX scope:All four servers. Only the configured Owner or Co-Owner may run it. It restores the exact template permission bits for existing managed roles, role rank order where safe, channel/category overwrites and the two-member interview limit. Custom permission overwrites on managed channels may be replaced, so check the report before confirming. The bot rechecks permissions afterward and attaches a detailed report of repairs and remaining issues. It never deletes channels or roles, changes unrelated roles or @everyone's server-level permissions, replaces the bot's role, or recreates missing resources. Move the bot role higher manually if necessary, and run /module setup for missing resources. Active interview permissions and categories with unrelated synced children are protected. Retain your Railway variables and database.


## Public accepted applications (1.0.4)
Run /application accepted-channel channel:#accepted-members in the public server as configured ownership. Optionally supply message with {member} and {type} placeholders and choose types:SMP only (default), Staff only, or Both. The selected existing text/announcement channel must be visible to Community Member or @everyone, and the bot must have View Channel and Send Messages there. The bot posts and pings the accepted member after a final interview acceptance; as of 1.0.5, consented submitted answers are included, while denial reasons, interview notes and known private invite links are excluded. Staff announcements are opt-in. Results from before configuration are not reposted. /application accepted-disable turns future announcements off. Reconfiguring or disabling cancels unsent announcements; failed deliveries retry up to ten times. Private applicant DMs and rule acknowledgment remain unchanged. Existing database and Railway variables are retained.


## Accepted application embeds (1.0.5)
The existing /application accepted-channel setting now posts the submitted questions and answers as a green accepted-application embed, with the configured acceptance message and applicant ping. Before opening any new form, applicants receive a clear notice and must agree that their answers may be published if they pass the final interview. Existing pending applications can opt in using /application publish-consent confirm:PUBLIC, before final acceptance. Older applications without consent receive only a generic acceptance announcement, not a public copy of their answers. The embed excludes reviewer details, interview notes, denial reasons and known private invite links; applicants should avoid entering personal information, credentials or other sensitive data. Configure Embed Links permission in the selected public acceptance channel. No new Railway variables are needed; the database upgrade adds a consent field automatically.


## Welcome messages (1.0.6)
Configure independently in any of the four servers using /welcome setup channel:#welcome message:"Welcome {member} to {server}! Member #{membercount}." style:Text or Embed. Omit message for the default. Placeholders are {member} (mention), {username}, {server}, and {membercount}. Only the joining member may be pinged; mass mentions are disabled. /welcome status shows the saved settings, /welcome preview displays an ephemeral example, and /welcome disable stops join announcements in the current server. Only configured ownership may edit welcome settings. The selected channel must allow Module Bot to view and send, plus Embed Links when using embeds. Config is persistent; the existing Server Members intent is required for join events. Messages send for new human join events while the bot is online, not for old members or missed offline joins. Existing template welcome information panels are unaffected. No new Railway variables are required.


## Forum SMP applications and movable staff panel (1.0.7)
Create a Discord Forum channel in the public server, then run /application forum setup channel:#smp-applications. The bot installs Video Application, Streamer Application, Under Review, Interview, Accepted and Denied tags and sets its post guidelines. This replaces Video/Streamer forms; the old SMP panel becomes a forum link. No new SMP applications can be submitted until the forum is configured. Select one type tag and write freely; see the 1.0.9 requirements below. Discord attachment links may expire. Posts are public; applicant may add Publish accepted: Yes to allow the accepted application embed. The submitted answers are snapshotted into the existing private staff review queue and staff continue using its buttons. /application forum submit retries an edited post by its original author. /application forum scan processes up to 50 active posts; /application forum disable pauses new forum submissions. Forum tags reflect review/acceptance status while that forum is configured. No archive backlog is automatically imported. The forum must permit community users to View Channel and Send Messages (create posts), and the bot View Channel, Read Message History, Send Messages in Threads, Manage Channels and Manage Threads. Server Members and Message Content intents must be enabled. Setup changes the selected forum's guidelines and application tags, without deleting unrelated tags.
Use /admin panel channel:#staff-applications in the public server to post/move the staff panel, containing Helper and Partner Manager (not direct Administrator applications). The previous panel is disabled and the selected channel is remembered through template refreshes. No new Railway variables or database reset required.


## Accepted member waves (1.0.8)
The configured /application accepted-channel now sends one plain-text message per 10 unique accepted applicants; individual acceptance embeds are no longer sent. Wave numbering starts at 1 and persists in PostgreSQL, and the next wave is reserved only when 10 distinct applicants have reached final acceptance. It lists Discord mentions and validated Minecraft usernames when those usernames were publicly posted or the applicant consented to publication. A small remainder stays queued across restarts. Private acceptance DMs and role acknowledgment continue immediately. /application wave-status shows the pending count and next number. The existing channel and pending acceptance jobs are retained; previous delivered individual announcements are not backfilled. Disable pauses sending and retains already queued jobs, while new acceptances made when disabled are not queued. Reconfiguring keeps reserved waves and sends them to the newly configured channel; type selection applies to future queued waves. The optional message is now a wave-wide welcome line supporting {wave} and {count}, and old per-app templates with {member}/{type} fall back to the default. No new Railway variables.

## Flexible AI forum review (1.0.9)
Video applications require a Minecraft username and video URL (or attached video). Streamer applications require a short paragraph and channel analytics as pasted metrics or screenshot attachments. No exact labels, template, audience threshold, channel URL, or streamer Minecraft username is required. Run /application forum setup again with the existing forum to refresh its guidelines, or /application forum scan to retry existing active posts. Existing submitted applications and staff buttons remain unchanged.
To enable AI, set FORUM_AI_BASE_URL to an HTTPS OpenAI-compatible API base (including its version path, e.g. /v1), FORUM_AI_API_KEY to your provider key, and FORUM_AI_MODEL to a supported model ID. Optionally set FORUM_AI_VISION_MODEL to a vision-capable model. The provider receives only public starter-post title/text and, with vision enabled, up to three Discord-hosted analytics image URLs; external links are not fetched by the bot. Use a provider that supports JSON responses and remote image input if using vision. Without AI or on provider failure, local extraction still works; screenshots that cannot be confirmed are flagged for staff review. AI checks completeness only, never authenticates authorship or analytics or decides acceptance. Optional publication consent is unchanged.

## Forum channel repair (1.0.10)
Use /application forum setup channel:#smp-applications review_channel:#application-review to explicitly repair a deleted, replaced or stale private review channel. The optional review_channel must be a separate text channel visible only to authorized managed reviewers and bot/ownership, with bot Read Message History, View Channel, Send Messages and Embed Links. If omitted, setup verifies the saved destination and can recover a unique private text channel named application-review. It never sends application records to the public forum or changes unrelated channel permissions. Active records are re-delivered on a review channel change. Forum starter messages are fetched directly from the thread with short retries, so missing parent caches no longer cause misrouting. Retry failed posts using /application forum submit or /application forum scan.
