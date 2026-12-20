# Discord setup

The Night Shift Gazette posts to one Discord channel: a header with the night's totals and a
"Needs your attention" list, then one embed per case. Cases with a pull request get ✅ Approve and
❌ Reject; every case gets 🔁 Evidence.

## 1. Create the bot

1. Open <https://discord.com/developers/applications>, choose **New Application**, name it `Mafia CI`.
2. **Bot** tab: **Reset Token** and copy it. Leave every privileged gateway intent **off**; the bot
   only needs the default `Guilds` intent.
3. **OAuth2 → URL Generator**: scopes `bot` and `applications.commands`, bot permission
   **Send Messages** (plus **Attach Files** so 🔁 Evidence can attach the evidence page). Open the URL
   and invite the bot to your server.
4. In Discord, enable **Developer Mode** (User Settings → Advanced), right-click the channel the
   Gazette goes to and **Copy Channel ID**.
5. Give the bot its face: on the **Bot** tab, upload
   [`assets/report/cat-avatar.png`](../assets/report/cat-avatar.png) as the icon and set the
   username to `Mafia CI`. Discord's API can't set this from code, so do it once here.

## 2. Configure

In `.env` (git-ignored; see `.env.example`):

```sh
DISCORD_BOT_TOKEN=...
DISCORD_CHANNEL_ID=...
```

Anyone who can press the buttons in that channel can approve a merge, so use a channel only the
team can see.

## 3. Use

```sh
npm run gazette   # write and post the latest ended night's Gazette (once per night)
npm run bots      # keep running in the morning: answers the buttons
```

`npm run gazette -- --night 2026-12-21` reports a given night; `--repost` posts it again.

The buttons work only after the night's run has ended. While it is open (the night loop has not
finished, or a case run would still be resumed) every button answers "still open" and changes
nothing.

- **✅ Approve** merges the case's PR (`gh pr merge --squash`) only if the case is `repaired`, its
  recorded SonarQube gate was OK and the gate is still OK when pressed.
- **❌ Reject** asks for a reason, then closes the PR with that reason as a comment.
- **🔁 Evidence** answers privately with the case's static evidence page
  (`runs/<night>/cases/<id>.html`).

Every answer is ephemeral (only the presser sees it), and each Approve and Reject is logged to
`runs/<night>.jsonl` as a `review` line. `gh` must be logged in on the machine running the bots.
