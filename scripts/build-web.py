#!/usr/bin/env python3
"""Compile the fork's game for the standalone browser page or offline Android shell."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://github.com/narmanb/candybox2-android/tree/codex/android-port"
GAME_NOTICE = ROOT / "candybox2_sourceCodeLicense.txt"


def compile_game(work, output, android):
    generated = []
    for script in ("genAscii", "genText"):
        target = work / f"{script}.ts"
        subprocess.run(
            [sys.executable, f"{script}.py", str(target)], cwd=ROOT / "pythonScripts",
            env={**os.environ, "PYTHONUTF8": "1"}, check=True,
        )
        generated.append(target)
    sources = sorted((ROOT / "libs").glob("*.ts"))
    sources += sorted((ROOT / "code/main").glob("*.ts"))
    sources += generated + sorted((ROOT / "code/arena").glob("*/*.ts"))
    compiled = work / "candybox2.js"
    subprocess.run(
        ["node", ROOT / "node_modules/typescript/bin/tsc", *sources,
         "--out", compiled, "--target", "ES5"],
        cwd=ROOT, check=True,
    )
    notice = GAME_NOTICE.read_text(encoding="utf-8")
    if android:
        notice = notice.replace("http://candybox2.github.io/candybox2_uncompressed.js", SOURCE)
    output.write_bytes(notice.encode("utf-8") + compiled.read_bytes())


def bundle_android(output):
    for folder in ("css", "libs", "licenses"):
        (output / folder).mkdir()
    for source in sorted((ROOT / "android/web").iterdir()):
        shutil.copyfile(source, output / source.name)
    for path in ("css/design.css", "css/invertColors.css", "libs/jquery-1.9.1.min.js",
                 "licenses/GPL-3.0.txt", "licenses/CC-BY-SA-3.0.txt", "licenses/jQuery-MIT.txt"):
        shutil.copyfile(ROOT / path, output / path)
    credits = []
    for path in sorted((ROOT / "ascii").rglob("*.txt")):
        with path.open(encoding="utf-8") as art:
            author = art.readline().strip()
        if author.startswith("@author"):
            credits.append(f"{path.relative_to(ROOT).as_posix()} — {author[7:].strip()}")
    (output / "licenses/ASCII-Credits.txt").write_text(
        "Candy Box 2 ASCII art · CC BY-SA 3.0 Unported\n\n" + "\n".join(credits) + "\n",
        encoding="utf-8",
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--android", metavar="ASSETS_DIRECTORY", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=ROOT / "build") as staging:
        work = Path(staging)
        if args.android is None:
            compile_game(work, ROOT / "candybox2.js", android=False)
            return
        output = work / "assets"
        output.mkdir()
        bundle_android(output)
        compile_game(work, output / "candybox2.js", android=True)
        target = args.android.resolve()
        if target.exists():
            shutil.rmtree(target)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(output, target)


if __name__ == "__main__":
    (ROOT / "build").mkdir(exist_ok=True)
    main()
