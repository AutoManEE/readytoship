# ReadyToShip by AutoManEE

**Can we ship? One look at every task, what it waits on, and what comes first.**

ReadyToShip is an Atlassian Forge app for Jira. It looks at the tasks in one Jira release (a fix version) and tells you how close the release is to shipping, what is holding it up, and which task to do first.

**What's different:** it shows the best path with the score after each move, scores any plan file before it's in Jira, and pulls decisions from "Decision:" comments.

## What it does

- **Release page** (a Jira project page): a score from 0 to 100%, a one-line verdict such as "Not yet", and a bar that splits every task into five statuses: Not started, Blocked, Missing info, In progress and Complete. Four tabs follow: **Overview**, **Blockers**, **Plan** and **Why this score**.
- **Plan tab**: one table of every open task in the order to do it (the best path to Ready), with the score after each move. Nothing in Jira changes.
- **Ask ReadyToShip**: a small chat on the page that answers questions such as "Is this ready to ship?" or "What blocks SHIP-1?" using only the app's own numbers. No outside AI and no network calls.
- **Upload a task file**: drop in an Excel, CSV, PDF, Word, text, Microsoft Project or Jira export file (up to 5 MB), check the rows, and score them. The file is read inside your browser and never sent anywhere.
- **Issue panel**: on any Jira issue, shows its status and a "Priority N" badge with its place in the do-first order (not Jira's Priority field), plus its **Prerequisites** (what it waits on), its **Deliverables** (what it holds up) and its findings.
- **Rovo agent (Release Captain)** and **MCP tools**: the same seven read-only questions. They work in Rovo chat, and outside AI apps can call the tools once a site or org admin turns on Forge MCP in Atlassian Administration (the feature is in Preview).

## Privacy

One Jira permission, `read:jira-work`. ReadyToShip only reads Jira and never changes it. It runs as the signed-in user, so people only see what they can already see. No storage and no outside services.

## Install

**Install link: [Install ReadyToShip on your Jira site](https://developer.atlassian.com/console/install/fad6073e-1d1b-484c-aaea-88cbd68b450d?signature=AYABeGl84mFIU2soTMbDhvfHsFMAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBNZWQteRbHDAJZGHQjgbdbAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDK19D%2Bkbauf7dpkFbQIBEIA7A3oZkgtVnYlrZ8nGmwUyy2hF8mRFijcnyYus5loTgvPlMGjGY%2Bda2Zbr%2Fd%2BpDfW27w6GKkYW%2BraeIB8AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGQsmNXKgL41%2Fr2KxTZlXpzAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMlfiQLVa2SovAX3W8AgEQgDtuk30oMdYSj9jqF3KX2ghSXIY0IazjUmQga%2BwaVtj78vqTC2UE5iUfZ8bVT%2BDjgn3ps2dH7UJAkP8AjwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAU5sRzNOYZ8PAhMcyaTqSuUAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy8B1hb%2By0f313kZoACARCAO4DMKLCteSRMcU5K7FEOdALXHVzaO1ZwulSnGWJVvS%2BpM5BsHWS%2FJsFM2pHgIXrhGyEhCr5pg2hAxTCBAgAAAAAMAAAQAAAAAAAAAAAAAAAAAOTfwZyZaV0BKvEjj0zU3Jf%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKwNJ8KXUJHbmYeqeDPIqYc7idrYrwwtTm%2FjawpCZrW1iy7w%2FLZr5GXKs0CK8ms9X3uYZ4rU%2FW8Q1I91qx6SmCcCXk%3D&product=jira)**

Or install it from this source:

```bash
npm install
npm install -g @forge/cli
forge login
forge register      # only if you are creating your own copy; otherwise keep the app id in manifest.yml
forge deploy
forge install --product jira --site <your-site>.atlassian.net
```

Then in Jira open a company-managed project, go to the project pages and choose ReadyToShip.

## Quick test for judges

1. Open the install link, choose your Jira site and approve read access.
2. In a company-managed project, open ReadyToShip from the project sidebar.
3. No releases yet? Click Upload and choose launch-groups.docx from https://github.com/AutoManEE/readytoship/blob/main/test/fixtures/upload/launch-groups.docx (use "Download raw file"). Check the rows, then Approve. Nothing is written to Jira.
4. For live data: create version 1.0, add 4 issues to it, mark one "is blocked by" another, then reload.
5. Open Rovo chat, pick "ReadyToShip Release Captain" and ask "Can we ship 1.0 in project KEY?"

## Run the tests

```bash
npm ci
npm test
```

Other checks:

```bash
npm run check:ui                    # builds the issue panel, the backend and the release page
npx tsc -p tsconfig.check.json      # type-checks UI props
node scripts/validate-manifest.cjs  # checks manifest.yml
```

## Sample projects

`npm run seed:demo -- --scenario easy --dry-run` previews sample Jira data offline. Without `--dry-run` it fills a Jira project you control (you supply the site and token at run time; nothing is stored in this repo).

Built by AutoManEE. Contact: Contact@AutoManEE.ai
