# Open-sourcing MoveClick — step by step

A checklist for taking this project from a local folder to a public, maintainable open-source
repository. Work top to bottom; each phase depends on the ones before it.

Legend: `[ ]` to do · `[x]` done · **(you)** = a decision or account only the owner can provide.

---

## 0. Where the project stands today (audited 2026-12-17)

| Check | Result | Action needed |
|---|---|---|
| Git repository | Not initialised yet | Phase E |
| `LICENSE` file | Missing (`package.json` says `Apache-2.0` as a placeholder) | Phase A + C |
| Secrets in files | None found. Only fake test keys in `tests/` (e.g. `sk-ant-api03-abc…`) | Keep it that way: Phase B |
| Personal paths / names in source | None found | — |
| Third-party product names | `plan.md` line 1 names another company's product | Phase B |
| Build output in repo | `node_modules/`, `out/`, `resources/bin/`, `*.tsbuildinfo` are git-ignored | — |
| Dependency licenses (shipped) | All permissive: MIT, Apache-2.0, Unlicense. Electron ships Chromium's notices in `LICENSES.chromium.html` | Phase C |
| Working MVP | Parts 1–5 done; UI, storage and end-to-end run still pending (see `TODO.md`) | See "When to publish" |

### Public from the first push

The repository is created **public** from day one. That has one consequence: **everything you
push is public forever**, including old commits. So Phases A–C (decisions, clean-up, LICENSE)
and a short README must be done *before* the first push, not after.

### When to announce

- Pushing early is fine: put a clear "work in progress / not usable yet" notice at the top of
  the README.
- **Announce widely** (social media, forums, launch posts) only after TODO Part 9, once someone
  can clone it, run `npm run dev`, add a key and watch a real task complete. First impressions
  decide stars and contributors.

---

## A. Decisions only you can make **(you)**

- [x] **Ownership.** Personal project, confirmed by the owner 2026-12-17. If any of this was built on work time, work equipment, or for a client or
      employer, get written confirmation of who owns the copyright **before** publishing.
- [x] **Project name: MoveClick** (package / repo: `moveclick`). Chosen 2026-12-17.
      - Free on npm (checked 2026-12-17). Before the first push, still check it is free on
        GitHub and do a quick web/trademark search.
      - The local folder name `skydive-opensource` is fine on your machine but must not be the
        public repo name.
- [x] **License: Apache-2.0** (chosen 2026-12-17). Choose one and keep it consistent everywhere:
      - **Apache-2.0** (current placeholder): permissive, includes an explicit patent grant,
        requires keeping a `NOTICE`. Common for larger projects.
      - **MIT**: shortest and simplest permissive license.
      - Either is compatible with all current dependencies.
- [ ] **Where it lives.** Personal GitHub account or a GitHub organisation (an org makes it
      easier to add co-maintainers later).
- [ ] **Commit email privacy.** Commits are public forever. If you do not want your personal or
      work email in them, use GitHub's no-reply address:
      `git config user.email "<id>+<username>@users.noreply.github.com"`
      (find it under GitHub → Settings → Emails).
- [ ] **Contribution terms.** Recommended: no CLA; ask contributors to sign off commits
      (Developer Certificate of Origin, `git commit -s`). Decide before the first outside PR.

---

## B. Clean the repo before the first commit

- [x] `plan.md`: kept private (in `.gitignore`). Either keep it private (do not commit it) or rewrite line 1 so it does not name
      another company's product. Its content is a good product brief and can become
      `docs/VISION.md`.
- [x] Re-run the secret scan right before committing:
      ```bash
      grep -rn -E "sk-ant-api|sk-proj-|AIza[0-9A-Za-z_-]{30}|BEGIN (RSA|OPENSSH) PRIVATE KEY" \
        --exclude-dir=node_modules --exclude-dir=.git . | grep -v -i "test"
      ```
      Expected output: nothing. Investigate anything that appears.
- [ ] Confirm nothing machine-specific is committed: no absolute `/Users/...` paths, no `.env`,
      no local screenshots.
- [ ] Add a `.env.example` only if the app ever reads env vars (today it deliberately does not:
      keys are entered in the app).
- [x] Rename `package.json` `name` / `productName` if you chose a new name in Phase A.

---

## C. Legal files

- [x] `LICENSE` with the full text of the chosen license and your name/organisation and year.
- [x] If Apache-2.0: a short `NOTICE` file (project name, copyright line).
- [x] Set `"license"` in `package.json` to the same SPDX id (`Apache-2.0` or `MIT`).
- [ ] `THIRD_PARTY_NOTICES.md`: list shipped dependencies and their licenses. Generate it rather
      than writing it by hand, for example:
      ```bash
      npx license-checker-rseidelsohn --production --markdown --out THIRD_PARTY_NOTICES.md
      ```
      Re-generate it before every release.
- [ ] Keep Electron's `LICENSE` and `LICENSES.chromium.html` inside packaged builds
      (electron-builder includes them by default; verify in the built `.app`).
- [ ] Optional: add an SPDX header (`// SPDX-License-Identifier: Apache-2.0`) to source files.

---

## D. Documentation for users and contributors

- [x] **README.md** (first version with a work-in-progress notice; demo video comes with Part 9). Sections:
  1. One-line description and a short screen recording or GIF of a real task.
  2. Status badge / "alpha" notice and supported platforms (macOS only for now; Windows and
     Linux planned).
  3. **How it works** in five lines (screenshot → model → one action → verify) with a link to
     `docs/ARCHITECTURE.md`.
  4. **Requirements:** macOS 14+, Node 22 (`.nvmrc`), Xcode Command Line Tools (Swift), an API
     key from a supported provider.
  5. **Quick start:** `git clone`, `npm install`, `npm run dev`, grant Accessibility + Screen
     Recording, add your key in Settings.
  6. **Privacy and cost:** screenshots and your instructions are sent to the AI provider *you*
     choose, using *your* key. Nothing goes to the project's servers (there are none). You pay
     your provider for usage.
  7. **Safety:** the agent controls your real mouse and keyboard. Stop with `Cmd+Shift+Esc`.
     Sensitive actions ask for confirmation, but supervise it, and do not leave it running
     unattended on important accounts.
  8. Development commands: `npm test`, `npm run test:desktop`, `npm run typecheck`,
     `npm run build`.
  9. Roadmap link, contributing link, license.
  10. A clear statement that the project is independent and not affiliated with any AI provider
      or other company.
- [x] **CONTRIBUTING.md**: setup steps, how to run unit vs desktop tests (desktop tests move the
      mouse, open TextEdit, and need the machine to themselves), code style, the
      "no mock functionality claimed as working" rule, the commit sign-off rule from Phase A.
- [x] **CODE_OF_CONDUCT.md**: Contributor Covenant 2.1 is the common choice; add a contact
      address.
- [x] **SECURITY.md**: essential for software that controls a computer. Include:
      - how to report privately (GitHub private vulnerability reporting, see Phase G), not public
        issues;
      - what is in scope: API-key leakage, safety-policy bypass (actions that should need
        confirmation but don't), prompt injection from on-screen content, the native helper
        accepting unsafe input, IPC/renderer escapes;
      - expected response time.
- [x] **`.github/ISSUE_TEMPLATE/`**: bug report (OS version, app version, provider + model,
      steps, action log *with keys and personal data removed*), feature request.
- [x] **`.github/pull_request_template.md`**: what changed, how it was tested (unit / desktop),
      screenshots for UI changes.
- [ ] Move the roadmap from `TODO.md` into GitHub Issues / a GitHub Project, label a few small
      items `good first issue`.

---

## E. Create the Git repository and push

Do this only after Phases A–C are done and a README with the work-in-progress notice exists
(Phase D can be finished later). The first push is public.

```bash
cd "/path/to/project"
git init -b main
git config user.name  "Your Name"
git config user.email "<id>+<username>@users.noreply.github.com"   # see Phase A

git add .
git status            # read the list: no node_modules, out, resources/bin, .env, plan.md (if you keep it out)
git commit -s -m "Initial commit: desktop agent core (driver, providers, engine)"

# Create the GitHub repo as PUBLIC and push.
gh repo create BuildsMandeep/moveclick --public --source . --push \
  --description "Open-source, bring-your-own-key AI agent that operates your desktop"
```

- [ ] The same day: add CI (Phase F), let it run once, then switch on `main` protection
      (Phase G1). Until G1 is active, only you can push (nobody else has write access), so the
      gap is small, but close it quickly.

- [ ] Add topics on GitHub: `ai-agent`, `computer-use`, `desktop-automation`, `electron`,
      `byok`, `macos`.

---

## F. Continuous integration (GitHub Actions)

Unit tests, typecheck and the Swift helper build can run in CI. The real-desktop tests cannot:
CI machines have no Accessibility / Screen Recording permission, so run them locally before
each release.

- [x] `.github/workflows/ci.yml`, two jobs:
      - `test` (the required check): `npm ci`, `npm run typecheck`, `npm test` on `ubuntu-latest`.
        The unit tests need no Mac, and Linux runners start right away.
      - `native helper (macOS)`: `npm run build:native` on `macos-latest`. Not required, because
        hosted macOS runners can sit in a queue for a long time (seen: jobs cancelled after
        "not acquired by Runner ... even after multiple attempts"), which would block every merge.
- [ ] Add the CI badge to the README.
- [ ] Later: a `release.yml` that builds and signs the macOS app on tags (Phase H).

---

## G. Repository settings and protection

### G1. Nobody pushes directly to `main`

Goal: every change reaches `main` only through a pull request that passed CI. Nobody (including
you) can push to `main` directly, force-push over its history, or delete it.

How the pieces fit:

- **Strangers can never push to your repo at all.** On a public repo, people without write access
  must fork it and open a pull request. You only need to be careful about who gets write access:
  Settings → Collaborators. Contributors do **not** need it.
- **A ruleset** stops people who *do* have write access (co-maintainers, and you) from bypassing
  pull requests and CI.

Before you start:

- [ ] The repo is public (Phase E), so rulesets work on the free GitHub plan. (They are only
      enforced on *private* repos with a paid plan; that does not apply here.)
- [ ] **CI (Phase F) must have run at least once** on the repo, so the `test` check exists and
      can be selected as required.

#### Option 1 — GitHub website

1. Repo → **Settings** → **Rules** → **Rulesets** → **New ruleset** → **New branch ruleset**.
2. **Ruleset name:** `Protect main`. **Enforcement status:** `Active`.
3. **Bypass list:** leave it **empty**, so the rules apply to everyone, admins included.
4. **Target branches:** **Add target** → **Include default branch**.
5. Tick these rules:
   - **Restrict deletions**: nobody can delete `main`.
   - **Block force pushes**: nobody can rewrite `main`'s history.
   - **Require a pull request before merging**:
     - **Required approvals:** `0` while you are the only maintainer (GitHub does not let you
       approve your own PR, so `1` would block you), `1` once there is a second maintainer;
     - tick **Dismiss stale pull request approvals when new commits are pushed**;
     - tick **Require conversation resolution before merging**.
   - **Require status checks to pass**: **Add checks** → select `test` (the CI job); tick
     **Require branches to be up to date before merging**.
6. **Create**.

#### Option 2 — command line (same ruleset)

Save as `ruleset.json` (not in the repo, or delete it afterwards):

```json
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": true
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": [{ "context": "test" }]
      }
    }
  ]
}
```

```bash
gh api -X POST repos/BuildsMandeep/moveclick/rulesets --input ruleset.json
gh api repos/BuildsMandeep/moveclick/rulesets          # lists it, check "enforcement": "active"
```

When a second maintainer joins, change `required_approving_review_count` to `1` (Settings →
Rules → Rulesets → `Protect main`).

**Prove it works** (do this once; it must fail):

```bash
git switch main
git commit --allow-empty -m "test: direct push should be rejected"
git push origin main          # expected: rejected with "Repository rule violations"
git reset --hard HEAD~1       # throw the test commit away
```

**Your own day-to-day flow after this:**

```bash
git switch -c fix/some-change
# …edit, commit…
git push -u origin fix/some-change
gh pr create --fill            # CI runs on the PR
gh pr merge --squash --delete-branch   # possible only after the "test" check passes
```

### G1b. Keep CI safe from outside pull requests

A pull request from a fork runs *their* code in *your* CI, so:

- [ ] Settings → Actions → General → **Workflow permissions:** **Read repository contents and
      packages permissions** (read-only token by default; `ci.yml` also sets `contents: read`).
- [ ] Same page → **Fork pull request workflows from outside collaborators:** at least
      **Require approval for first-time contributors** (safer: **for all outside
      collaborators**). Read the diff before clicking "Approve and run".
- [ ] Never use `pull_request_target` together with checking out the PR's code; and keep
      signing/notarization secrets only in the release workflow that runs on your tags
      (Phase H), never on PR builds.

### G2. Other security settings

- [ ] Settings → Code security: enable **Dependabot alerts**, **Dependabot security updates**,
      **secret scanning** and **push protection**, and **private vulnerability reporting**
      (referenced from `SECURITY.md`).
- [x] `.github/dependabot.yml` for `npm` and `github-actions`, weekly, with a 14-day cooldown on
  version updates. `@types/node` major bumps are ignored: they must follow Electron's Node version.
- [ ] Enable GitHub Discussions for questions, keep Issues for bugs and features.
- [ ] Add `CODEOWNERS` once there is more than one maintainer.

---

## H. First release

- [ ] Finish TODO Parts 6–9 so the release actually works end to end.
- [ ] Versioning: semantic versioning, start at `0.1.0` (pre-1.0 = breaking changes allowed).
- [ ] `CHANGELOG.md` (Keep a Changelog format).
- [ ] Packaging with electron-builder:
      - include `resources/bin/desktop-helper` as an extra resource and make sure the app finds
        it when packaged;
      - build for both Apple Silicon and Intel, or ship a universal binary.
- [ ] **Code signing and notarization (macOS)**:
      - needs a paid Apple Developer Program membership **(you)**;
      - sign the app *and* the bundled `desktop-helper` with a Developer ID certificate, hardened
        runtime enabled, then notarize;
      - why it matters here: macOS ties Accessibility and Screen Recording permissions to the
        app's signature. Unsigned or ad-hoc-signed builds trigger Gatekeeper warnings, and users
        may have to grant permissions again after every update;
      - store signing credentials only as GitHub Actions secrets, never in the repo.
- [ ] If you ship unsigned builds first, say so on the release page and explain how to open them.
- [ ] Publish SHA-256 checksums next to every download.
- [ ] Tag and publish: `git tag v0.1.0 && git push --tags`, then create the GitHub Release with
      notes from the changelog.
- [ ] Before every release, run locally: `npm run typecheck && npm test && npm run test:desktop`,
      plus one real task with a real API key.

---

## I. Announce

- [ ] Final pass over the README on a fresh clone (follow it exactly on a clean machine or new
      user account).
- [ ] Double-check `Protect main` is active (Phase G1) and the direct-push test is still rejected.
- [ ] Remove the "work in progress" notice from the README once Part 9 works end to end.
- [ ] Pin 5–10 well-described issues, including `good first issue`s.
- [ ] Announce with the demo video: be specific about what works today (macOS, providers
      supported) and what does not yet (Windows, Linux).
- [ ] Respond to the first issues and PRs quickly; early contributors decide whether others join.

---

## Ongoing maintenance

- [ ] Review Dependabot PRs weekly; Electron security releases are frequent and matter for an
      app with this much system access.
- [ ] Re-generate `THIRD_PARTY_NOTICES.md` before each release.
- [ ] Triage security reports first, privately, and publish an advisory when fixed.
- [ ] Keep `docs/ARCHITECTURE.md` and the README in sync with what is actually implemented.
