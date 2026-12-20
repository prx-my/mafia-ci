# Slack setup

Slack gets the same Gazette as Discord: a header with the night's totals and "Needs your
attention", then one message per case with ✅ Approve, ❌ Reject and 🔁 Evidence. It is a Slack app
over **Socket Mode**, so no public URL or webhook is needed.

## 1. Create the app (about 2 minutes)

1. Open <https://api.slack.com/apps> → **Create New App** → **From a manifest**, pick the
   workspace, and paste [`slack/manifest.yml`](../slack/manifest.yml).
2. **Basic Information → App-Level Tokens**: **Generate Token and Scopes**, add the scope
   `connections:write`, and copy the `xapp-...` token.
3. **Install App** → **Install to Workspace**, then copy the **Bot User OAuth Token** (`xoxb-...`).
4. In Slack, invite the bot to the Gazette's channel (`/invite @Mafia CI`), and copy the channel ID
   (channel name → **About** → bottom of the panel).
5. Give the app its face: **Basic Information → Display Information**, upload
   [`assets/report/cat-avatar.png`](../assets/report/cat-avatar.png) as the app icon and set the
   name to `Mafia CI`. The manifest has no icon field and the API can't set it, so do it once here.

## 2. Configure

In `.env` (git-ignored; see `.env.example`):

```sh
SLACK_BOT_TOKEN=xoxb-...
SLACK_APP_TOKEN=xapp-...
SLACK_CHANNEL_ID=C...
```

## 3. Use

```sh
npm run gazette   # write and post the latest ended night's Gazette (once per night)
npm run bots      # keep running in the morning: answers the buttons over Socket Mode
```

The buttons behave exactly as in Discord (see [setup-discord.md](setup-discord.md)): they work
only after the night's run has ended, Approve merges only a `repaired` PR whose gate is OK when
pressed, Reject opens a dialog for the reason and closes the PR with it, and every answer is
ephemeral.
