# FretForge Development — Project setup

Status: pending [OPS-01](https://github.com/KennyG1990/FretForge/issues/23).

The desired GitHub Projects v2 board is a private owner-level project linked to KennyG1990/FretForge, so it appears on the repository Projects tab. Repository issues remain canonical; the board provides planning views. Do not change repository visibility.

From an authenticated desktop with GitHub CLI and Python 3, verify the account using `gh auth status`. If Projects scope is absent, use `gh auth refresh -s project`. Run `python bootstrap.py` from the checked-out repository. This adapted bootstrap uses the existing repository and its existing 22 issues. It does not recreate the repo or rewrite files. It checks project identity, refuses ambiguous/public existing projects and avoids adding existing items.

The script has not been exercised against a live authenticated CLI here. If linking reports an existing relationship, inspect the repository Projects tab and resolve manually rather than creating another board.

Configure status (Todo/In Progress/Done; optionally Backlog, Ready, Review, Blocked), priority P0/P1/P2, milestone M0–M3, subsystem and verification evidence as useful. Add #23 while setup remains pending. Confirm the 22 feature items, record actual project URL in README and WORK-LOG, then close #23 with evidence.
