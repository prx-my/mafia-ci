# Mafia CI: Who Killed the Build?

Omega agents run overnight. They find order-dependent pytest victims, prove the culprit by experiment, repair the leak, verify the repair (including the SonarQube gate), and post a morning Gazette to Discord and Slack.

> Work in progress.

## Development

Requires Node ≥ 22.18.

```sh
npm ci
npm test       # vitest with coverage (coverage/lcov.info)
npm run lint   # eslint
npm run build  # tsc
```

Copy `.env.example` to `.env` for secrets. `.env` is git-ignored.

## Credits

Built with Tirion. Claude Code assisted with planning and review.

## License

MIT
