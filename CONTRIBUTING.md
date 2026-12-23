# Contributing to MoveClick

Thanks for helping. This guide covers how to propose a change, from fork to merged pull request.

## Before you start

- **Bugs and ideas:** open an issue first (use the templates). For anything bigger than a small
  fix, wait for a maintainer to agree on the approach before writing a lot of code.
- **Security problems:** do **not** open a public issue. See [SECURITY.md](SECURITY.md).
- Look for issues labelled `good first issue` if you are new.

## Workflow: fork → branch → pull request

You do not need write access to this repository. Every contribution goes through a fork.

1. **Fork** the repository on GitHub (the "Fork" button, top right).
2. **Clone your fork** and add this repository as `upstream`:

   ```bash
   git clone https://github.com/<your-username>/moveclick.git
   cd moveclick
   git remote add upstream https://github.com/BuildsMandeep/moveclick.git
   ```

3. **Create a branch** from an up-to-date `main`:

   ```bash
   git fetch upstream
   git switch -c fix/short-description upstream/main
   ```

4. **Make your change**, then run the checks (see below).
5. **Commit with a sign-off** (see "Developer Certificate of Origin"):

   ```bash
   git commit -s -m "Fix: clear description of the change"
   ```

6. **Push to your fork** and open a pull request against `main` of this repository:

   ```bash
   git push -u origin fix/short-description
   ```

7. CI runs on your pull request. A maintainer may need to approve the first run. Address review
   comments by pushing more commits to the same branch.

Keep your branch current with `git fetch upstream && git rebase upstream/main` if `main` moves
ahead.

## Setup and checks

Requirements: macOS 14+, Node.js 22 (`.nvmrc`), Xcode Command Line Tools.

```bash
npm install
npm run build:native   # Swift helper
npm run typecheck
npm test               # must pass before you open a pull request
```

If your change touches the native helper, the driver, or the observer, also run the real desktop
tests locally and say so in the pull request:

```bash
npm run test:desktop
```

These tests move the mouse, open TextEdit and type, so give the machine to them while they run.
They need Accessibility and Screen Recording permission for your terminal or editor. CI cannot
run them.

## Rules for changes

- **Nothing fake.** Do not add mock or placeholder behaviour and present it as working. If
  something is not implemented, it must fail with a clear error.
- **Tests with every behaviour change.** Unit tests for logic; describe manual or desktop testing
  in the pull request when automation is involved.
- **Safety first.** Changes must not weaken action validation, confirmation rules, key handling
  or the emergency stop. Explain any change to these areas in detail.
- **No hardcoded model names.** Models come from the provider's model list or user input.
- **Secrets never leave the main process** and never appear in logs, errors or history.
- TypeScript is strict; keep `npm run typecheck` clean. Follow the style of the surrounding code.
- One topic per pull request. Small pull requests get reviewed faster.

## Developer Certificate of Origin (DCO)

By signing off a commit (`git commit -s`) you confirm that you wrote the change or otherwise have
the right to submit it under the project's license, as described in the
[Developer Certificate of Origin 1.1](https://developercertificate.org/). There is no separate
contributor agreement to sign.

## License

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
