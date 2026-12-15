---
name: readytoship-release-readiness
description: Use ReadyToShip's MCP tools to tell whether a Jira issue or release is ready to ship, what blocks it, what was already decided, task statuses and priorities, what-if scenarios, the path to green, and a Go/No-Go brief. Use when the user asks "can we ship?", "what's blocking the release?", "what if we cut X?", or wants a release summary for stakeholders.
---

# ReadyToShip release readiness (MCP skill)

ReadyToShip is a Forge app for Jira. Its tools are exposed through the Atlassian MCP server
(https://mcp.atlassian.com) by the app's rovo:mcp module. Every tool is read-only and runs as the
signed-in user, so it only sees issues that user can see.

## Tools

| Tool | Use it when | Key inputs |
| --- | --- | --- |
| assess-issue-readiness | "Is SHIP-42 ready?" | issueKey, preset |
| assess-release-readiness | "Can we ship 2.4.0?" | projectKey, version, preset |
| find-ship-blockers | "What is blocking 2.4.0?" | projectKey, version |
| get-decision-log | "What did we already decide?" | projectKey, version |
| simulate-release-scenario | "What if we finish SHIP-4 and SHIP-1 gets fixed?" | projectKey, version, descope, resolveBlockers, finish (comma-separated keys) |
| plan-path-to-green | "What's the fastest way to green?" | projectKey, version, targetScore |
| draft-go-no-go-brief | "Write the Go/No-Go for leadership" | projectKey, version |

preset is optional: startup, standard (default) or strict.

Every task has one status, always listed in this order: Not started, Blocked, Missing info, In progress, Complete.

The release report also lists "What tasks still need" and "What could change". Show these in plain words, by Jira key.

## How to answer

1. Fewest words. Lead with the verdict and score, for example "Not yet: 56%. Unblock 2 tasks to ship with caveats."
2. Then the status split in order, then the top 3 tasks to do first, by number with issue keys. Show what each task needs first ("None" if it can start now) and deliverables as keys. Do not explain how priorities are worked out.
3. For what-ifs, show "before -> after" and say nothing in Jira changed.
4. Quote recorded decisions instead of reopening them.
5. Never invent issue keys, people, dates or numbers.

## Example

User: "Can we ship SHIP 2.4.0 on Friday? If not, what's the fastest fix?"

1. Call assess-release-readiness { projectKey: "SHIP", version: "2.4.0" } -> 56%, Not yet. Not started 11%, Blocked 22%, Missing info 11%, In progress 22%, Complete 33%. Do these first: 1 SHIP-1, 2 SHIP-4, 3 SHIP-2.
2. Call plan-path-to-green -> resolve SHIP-1 (64%), finish SHIP-4 (69%), finish SHIP-2 (74%), finish SHIP-6 (82%, Ready). 7 moves reach 100%.
3. Answer: "Not yet: 56%. Unblock 2 tasks to ship with caveats. First: SHIP-1. Four moves reach 82%, Ready."
