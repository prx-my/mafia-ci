# Slack setup

Quick link: [Create Mafia CI in your Slack workspace](https://api.slack.com/apps?new_app=1&manifest_yaml=display_information%3A%0A%20%20name%3A%20Mafia%20CI%0A%20%20description%3A%20The%20Night%20Shift%20Gazette%2C%20order-dependent%20test%20cases%20proven%20and%20repaired%20overnight.%0A%20%20background_color%3A%20%22%231d1c1d%22%0Afeatures%3A%0A%20%20bot_user%3A%0A%20%20%20%20display_name%3A%20Mafia%20CI%0A%20%20%20%20always_online%3A%20false%0A%20%20slash_commands%3A%0A%20%20%20%20-%20command%3A%20%2Fgoodnight%0A%20%20%20%20%20%20description%3A%20%22Night%20falls%3A%20start%20the%20night%20shift%20%28operators%29%22%0A%20%20%20%20%20%20usage_hint%3A%20%22%5Bhours%2C%20default%206.5%2C%20at%20most%208%5D%22%0A%20%20%20%20%20%20should_escape%3A%20false%0A%20%20%20%20-%20command%3A%20%2Fwakeup%0A%20%20%20%20%20%20description%3A%20%22Town%2C%20wake%20up%3A%20deliver%20the%20morning%20paper%22%0A%20%20%20%20%20%20should_escape%3A%20false%0A%20%20%20%20-%20command%3A%20%2Fnightshift%0A%20%20%20%20%20%20description%3A%20How%20the%20night%20shift%20is%20doing%0A%20%20%20%20%20%20should_escape%3A%20false%0Aoauth_config%3A%0A%20%20scopes%3A%0A%20%20%20%20bot%3A%0A%20%20%20%20%20%20-%20chat%3Awrite%0A%20%20%20%20%20%20-%20commands%0A%20%20%20%20%20%20-%20files%3Awrite%0Asettings%3A%0A%20%20interactivity%3A%0A%20%20%20%20is_enabled%3A%20true%0A%20%20org_deploy_enabled%3A%20false%0A%20%20socket_mode_enabled%3A%20true%0A%20%20token_rotation_enabled%3A%20false%0A) opens Slack's "Create app" with [`slack/manifest.yml`](../slack/manifest.yml) filled in (without its comments). Each workspace creates its own app: a Socket Mode app without public distribution can't be installed into other workspaces. Then continue with step 2 of "Create the app" below.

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
MAFIA_OPERATORS_SLACK=U...   # comma-separated user ids
```

Only operators may run `/goodnight`, the early edition, a `/wakeup` that posts, ✅ Approve and ❌
Reject. A user id is under the person's profile → **⋮** → **Copy member ID**. With
`MAFIA_OPERATORS_SLACK` empty, those all refuse and say which variable to set.

### Updating an installed app

The manifest now asks for the `commands` and `files:write` scopes (`files:write` also carries the
Gazette's art) and declares `/goodnight`, `/wakeup` and `/nightshift`. An app created from the
older manifest needs both once: **App Manifest** → paste [`slack/manifest.yml`](../slack/manifest.yml)
→ **Save**, then **Install App → Reinstall to Workspace**. That is Prakhar's step: the commands
and the art uploads don't work until the app is reinstalled.

## 3. Use

```sh
npm run bots      # keep running: the buttons, the commands and the daily schedule, over Socket Mode
npm run gazette   # write and post the latest ended night's Gazette by hand (once per night)
```

The commands, `/goodnight [hours]`, `/wakeup` and `/nightshift`, and the daily schedule behave as
in Discord (see [setup-discord.md](setup-discord.md#3-use)). Slack has no command
registration step: the manifest declares them, and Socket Mode delivers them without a URL.

The buttons behave exactly as in Discord (see [setup-discord.md](setup-discord.md)): they work
only after the night's run has ended, Approve and Reject are for operators only, Approve merges only a `repaired` PR whose gate is OK when
pressed, Reject opens a dialog for the reason and closes the PR with it, and every answer is
ephemeral.
