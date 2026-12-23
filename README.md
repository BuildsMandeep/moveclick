# MoveClick

An open-source, bring-your-own-key AI agent that operates your desktop. You describe a task in
plain language. MoveClick looks at the screen, decides on one mouse or keyboard action, does it,
checks the result, and repeats until the task is done.

[![CI](https://github.com/BuildsMandeep/moveclick/actions/workflows/ci.yml/badge.svg)](https://github.com/BuildsMandeep/moveclick/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

> **Work in progress: not usable as an app yet.**
> The core (native macOS driver, AI providers, agent loop, safety rules) is built and tested.
> The desktop app around it (settings screen, key storage, task window) is being built now.
> See [TODO.md](TODO.md) for exact progress. Star or watch the repo to follow along.

## How it works

1. Take a screenshot of the screen.
2. Send it, with your task, to the AI model **you** choose, using **your** API key.
3. The model answers with exactly one structured action (`click`, `type_text`, `press_key`, …).
4. MoveClick validates the action, asks you first if it is sensitive, then performs it.
5. It checks whether the screen changed, and the loop continues until the task is finished.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Status

| Part | State |
|---|---|
| macOS native helper (mouse, keyboard, screenshots, apps) | ✅ built, tested on a real desktop |
| Action schema and validation | ✅ |
| AI providers: Anthropic, OpenAI, Google Gemini, any OpenAI-compatible endpoint | ✅ (mock-tested; live test pending) |
| Agent loop: observe → plan → act → verify, pause / resume / stop, safety confirmations | ✅ |
| Encrypted key storage, settings, history | ⏳ next |
| Electron app, UI, overlay, emergency stop shortcut | ⏳ |
| Windows and Linux | 🗓 planned |

## Privacy, cost and safety

- **No server.** Requests go straight from your computer to the AI provider you pick. Screenshots
  and your task text are sent to that provider and nowhere else.
- **Your key, your bill.** You pay your provider for usage. Keys will be stored encrypted with
  the operating system's keychain, never in plain text.
- **It controls your real mouse and keyboard.** Sensitive actions (sending, deleting, paying,
  …) ask for confirmation, and there is a global stop shortcut, but supervise it and do not leave
  it running unattended on important accounts.

## Development

Requirements: macOS 14 or newer, Node.js 22 (see `.nvmrc`), Xcode Command Line Tools (for
Swift: `xcode-select --install`).

```bash
git clone https://github.com/BuildsMandeep/moveclick.git
cd moveclick
npm install
npm run build:native   # compiles the Swift helper into resources/bin
npm run typecheck
npm test               # unit tests, no desktop control
```

Real desktop tests move the mouse, open TextEdit and type. They need Accessibility and Screen
Recording permission for your terminal or editor, and you must not touch the mouse or keyboard
while they run:

```bash
npm run test:desktop
```

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Please report security
problems privately, as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[Apache License 2.0](LICENSE).

MoveClick is an independent project. It is not affiliated with, endorsed by, or sponsored by any
AI provider or other company. Product names are used only to describe compatibility.
