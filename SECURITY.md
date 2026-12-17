# Security policy

MoveClick controls a real mouse and keyboard and handles AI provider API keys, so security
reports are taken seriously.

## Reporting a vulnerability

**Do not open a public issue.** Report privately through GitHub:
[Report a vulnerability](../../security/advisories/new) (Security tab → "Report a vulnerability").

Please include what you found, steps to reproduce, the affected version or commit, and the
impact you expect.

You can expect an acknowledgement within 7 days. Once a fix is ready, a security advisory is
published and you are credited unless you prefer not to be.

## In scope

- API key leakage (logs, errors, history, renderer process, network to anyone other than the
  chosen provider).
- Safety-policy bypass: an action that should require confirmation but does not, or a way around
  the emergency stop.
- Prompt injection from on-screen content that leads to harmful actions despite the safety rules.
- The native helper accepting unsafe input (for example, launching something other than a named
  application).
- Escapes from the sandboxed renderer or misuse of the IPC bridge.

## Out of scope

- A model making a wrong but harmless click. Report that as a normal bug.
- Problems in the AI providers' own services.

## Supported versions

Until version 1.0, only the latest release and the `main` branch receive security fixes.
