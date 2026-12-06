#!/usr/bin/env python3
"""Link a private Projects v2 board to the already initialized repository."""
import json
import pathlib
import shutil
import subprocess

OWNER = "KennyG1990"
REPO = OWNER + "/FretForge"
TITLE = "FretForge Development"
ROOT = pathlib.Path(__file__).resolve().parent

def run(*args):
    return subprocess.check_output(args, text=True).strip()

def main():
    if not shutil.which("gh"):
        raise SystemExit("Install and authenticate GitHub CLI.")
    who = run("gh", "api", "user", "--jq", ".login")
    if who.casefold() != OWNER.casefold():
        raise SystemExit("Wrong GitHub account.")
    projects = json.loads(run("gh", "project", "list", "--owner", OWNER, "--limit", "1000", "--format", "json"))["projects"]
    matches = [p for p in projects if p["title"] == TITLE]
    if len(matches) > 1 or any(p.get("public") is not False for p in matches):
        raise SystemExit("Ambiguous project or privacy not confirmed. Review manually.")
    backlog = json.loads((ROOT / "docs/BACKLOG.json").read_text(encoding="utf-8"))
    issues = json.loads(run("gh", "issue", "list", "--repo", REPO, "--state", "all", "--limit", "1000", "--json", "title,url"))
    urls = []
    for entry in backlog:
        hits = [i["url"] for i in issues if i["title"].startswith("[" + entry["id"] + "]")]
        if len(hits) != 1:
            raise SystemExit("Missing or duplicate " + entry["id"])
        urls.extend(hits)
    if matches:
        project = matches[0]
    else:
        project = json.loads(run("gh", "project", "create", "--owner", OWNER, "--title", TITLE, "--format", "json"))
    number = str(project["number"])
    run("gh", "project", "edit", number, "--owner", OWNER, "--visibility", "PRIVATE", "--description", "FretForge development and repository issue tracking")
    run("gh", "project", "link", number, "--owner", OWNER, "--repo", REPO)
    items = json.loads(run("gh", "project", "item-list", number, "--owner", OWNER, "--limit", "1000", "--format", "json"))["items"]
    existing = {i.get("content", {}).get("url") for i in items}
    for url in urls:
        if url not in existing:
            run("gh", "project", "item-add", number, "--owner", OWNER, "--url", url)
    final = json.loads(run("gh", "project", "item-list", number, "--owner", OWNER, "--limit", "1000", "--format", "json"))["items"]
    final_urls = {i.get("content", {}).get("url") for i in final}
    if not set(urls).issubset(final_urls):
        raise SystemExit("Some issues are not verified in project.")
    print(run("gh", "project", "view", number, "--owner", OWNER, "--format", "json"))
    print("Verified 22 feature items; verify repository Projects tab and record URL.")
    print("https://github.com/users/" + OWNER + "/projects/" + number)

if __name__ == "__main__":
    main()
