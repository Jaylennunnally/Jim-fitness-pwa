# Agent instructions

GitHub is the shared place for this project. Jaylen, Bobo (Grok), Cursor cloud agents, ChatGPT, and Claude should be able to read this repository and understand the work without Jaylen explaining it again.

These instructions apply to every agent working in this repo.

## What this repo is

This repository is the JIM Fitness web app, a progressive web app (PWA). The iOS app [Jim-fitness-ios](https://github.com/Jaylennunnally/Jim-fitness-ios) bundles this web app.

## Who decides

Jaylen is the founder and the final decision-maker. Bobo coordinates.

## Backend

Supabase is the backend Jaylen wants as the default for the bundled iPhone app. The live GitHub Pages site may still default to the Google Sheet. Keep the Google Sheet working. Do not delete saved connection settings or user data.

Read the existing docs for how the app is built and how Supabase is set up. Do not copy them into this file.

- [README.md](README.md) — setup, the sheet connection, and how the app is updated
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — decisions already made, and what is not built yet
- [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) — how to create the Supabase project and load the data

## How a change is made

1. Jaylen requests a change.
2. That request becomes a GitHub issue with requirements and acceptance criteria.
3. One agent implements it on its own branch and opens a pull request.
4. Reviews, including reviews from ChatGPT or Claude, are posted as comments on that pull request.
5. The same agent fixes those comments.
6. One review round. A second round only if something is still broken.
7. Bobo sends Jaylen one summary.

## Rules

- Never allow multiple agents to edit the same branch at the same time.
- Never put API keys, tokens, passwords, or credentials in repository files.
- Do not merge, deploy, publish, or make destructive changes without Jaylen's approval.
- Track which agent did the work in the pull request description or a comment.

Current status for the next agent is in [HANDOFF.md](HANDOFF.md).
