"""Build the release artifacts: compiled frontend + sdist + wheel, then check the wheel ships the app.

Usage (from the repo root, with the dev venv active or via its python):

    python tools/build_dist.py               # npm ci + npm run build + python -m build
    python tools/build_dist.py --skip-npm    # reuse the existing src/databroom_gui/static/

A wheel built without the compiled frontend would install a server with no UI, so the
script fails when static/index.html or any asset it references is missing from the wheel, or an example
project of the guides, or the copyright notice of a library of the page (frontend/thirdPartyNotices.ts).
"""

import argparse
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
STATIC = ROOT / "src" / "databroom_gui" / "static"
EXAMPLES = ROOT / "src" / "databroom_gui" / "examples"
DIST = ROOT / "dist"


def run(command, cwd):
    print("$", " ".join(command), flush=True)
    # npm is a .cmd script on Windows: resolve it so no shell is needed
    executable = shutil.which(command[0]) or command[0]
    subprocess.run([executable, *command[1:]], cwd=cwd, check=True)


def referenced_assets(index_html: str):
    return sorted(set(re.findall(r'(?:src|href)="/(assets/[^"]+)"', index_html)))


def check_wheel(wheel: Path) -> None:
    with zipfile.ZipFile(wheel) as archive:
        names = set(archive.namelist())
        index = "databroom_gui/static/index.html"
        if index not in names:
            raise SystemExit(f"{wheel.name}: missing {index} (frontend not built?)")
        html = archive.read(index).decode("utf-8")
        notices = "databroom_gui/static/third-party-notices.txt"
        noticed = archive.read(notices).decode("utf-8") if notices in names else ""
    missing = [a for a in referenced_assets(html) if f"databroom_gui/static/{a}" not in names]
    if missing:
        raise SystemExit(f"{wheel.name}: index.html references assets not in the wheel: {missing}")
    libraries = json.loads((FRONTEND / "package.json").read_text(encoding="utf-8"))["dependencies"]
    silent = [name for name in libraries if not re.search(rf"^{re.escape(name)} \d", noticed, re.MULTILINE)]
    if silent:
        raise SystemExit(f"{wheel.name}: no copyright notice of {silent} in {notices}")
    examples = {path.relative_to(ROOT / "src").as_posix() for path in EXAMPLES.glob("*/*.broomflow")}
    if not examples or not examples <= names:
        raise SystemExit(f"{wheel.name}: missing example projects of the guides: {sorted(examples - names)}")
    static = sorted(n for n in names if n.startswith("databroom_gui/static/"))
    print(f"{wheel.name}: {len(static)} static files, index.html and its {len(referenced_assets(html))} assets present")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--skip-npm", action="store_true", help="do not run npm ci / npm run build")
    args = parser.parse_args()

    if not args.skip_npm:
        run(["npm", "ci"], FRONTEND)
        run(["npm", "run", "build"], FRONTEND)
    if not (STATIC / "index.html").is_file():
        raise SystemExit("src/databroom_gui/static/index.html not found: run without --skip-npm")

    if DIST.exists():
        shutil.rmtree(DIST)
    run([sys.executable, "-m", "build", "--outdir", str(DIST)], ROOT)
    wheels = list(DIST.glob("*.whl"))
    if len(wheels) != 1:
        raise SystemExit(f"expected one wheel in dist/, found {wheels}")
    check_wheel(wheels[0])
    for artifact in sorted(DIST.iterdir()):
        print("built", artifact.relative_to(ROOT))


if __name__ == "__main__":
    main()
