<!-- universal-workflow:pointer:start -->
**Agent entry point** · Load [WORKFLOW.md](WORKFLOW.md) and the project adapter before work. The approved universal procedure supersedes older embedded summaries. Preserve local safety and release controls.
<!-- universal-workflow:pointer:end -->

<!-- github-decision-privacy:start -->
## GitHub privacy and decision records

Apply this rule to public and private repositories, including files, commits, issues, pull requests, reviews, comments, boards, wikis, releases, logs and attachments.

- Keep conversations private. Never quote the user, attribute remarks to them, retell a chat, or publish prompts, transcripts, chat links, session IDs or screenshots of conversations. This also applies when a template asks for the original request.
- Write the decision in your own words. Give the goal, why the approach was chosen, scope, constraints, tradeoffs and how to verify it. Include open questions and the next action when relevant. Distinguish confirmed decisions from proposals. Preserve technical credit and permission limits.
- Use repository-relative paths, environment variables or generic placeholders. Omit local directories, usernames, hostnames, private addresses, machine-specific setup and secrets. Reference a safe project artifact for evidence.
- Before publishing, inspect the full diff, commit message, outgoing text and attachments. Redact private details or keep the affected material local. Publish only the context needed to continue the work.
<!-- github-decision-privacy:end -->

# Agent instructions

GitHub-first, effective 2026-12-05. Read README, requirements, architecture, the assigned Roadmap card, validation, and related issues/PRs before work. Do not treat external notes as authoritative. Preserve requirement IDs and link each change to its owning card.

Loop: 1. Reconcile current records and repository. 2. Research alternatives and provenance. 3. Identify gaps and constraints. 4. Define bounded work on the card, dependencies and acceptance criteria. 5. Plan design and tests. 6. Implement on a scoped branch. 7. Run independent acceptance tests and record results. 8. Review changes and update requirements/decisions. 9. Reconcile remaining gaps and choose next eligible card. This is a proposed project-specific loop, not a verbatim copy of any external workflow.

Never report completion without evidence; distinguish simulated audio tests from physical-device tests. Do not modify held-out acceptance fixtures to make a failure pass. Do not introduce paid CI, external APIs, telemetry or licensed content without owner approval. No credentials in repo. Use local runs first; document commands and results. Keep core lesson and scoring functions offline. Use original or explicitly licensed audio and record attribution. No imitation of proprietary UI/assets. Major platform, licensing and monetization decisions remain open. All planned targets are provisional until baseline measurements.
