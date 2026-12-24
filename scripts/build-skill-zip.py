#!/usr/bin/env python3
"""Build the standalone Skill zip (zero third-party dependencies).

Output: dist/workbuddy-shared-tasks-skill.zip
Inside the zip:
  workbuddy-shared-tasks/SKILL.md
  workbuddy-shared-tasks/scripts/shared_tasks.mjs
"""
import os
import zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_DIR = os.path.join(ROOT, "dist")
OUT_ZIP = os.path.join(OUT_DIR, "workbuddy-shared-tasks-skill.zip")

FILES = [
    ("SKILL.md", "workbuddy-shared-tasks/SKILL.md"),
    ("scripts/shared_tasks.mjs", "workbuddy-shared-tasks/scripts/shared_tasks.mjs"),
]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    with zipfile.ZipFile(OUT_ZIP, "w", zipfile.ZIP_DEFLATED) as z:
        for src_rel, arc_name in FILES:
            z.write(os.path.join(ROOT, src_rel), arc_name)
    print(f"Built {OUT_ZIP} ({os.path.getsize(OUT_ZIP)} bytes)")


if __name__ == "__main__":
    main()
