"""Copy an explicit set of read-only application resources. Never walk the checkout."""

from hashlib import sha256
import shutil
import sys
import unicodedata
from pathlib import Path


def regular_file(root: Path, name: str) -> Path:
    parts = name.split("/")
    if (not name or name != name.strip() or "\\" in name or ":" in name
            or any(not part or part.startswith(".") or part == "__pycache__" for part in parts)
            or any(not char.isprintable() for char in name)
            or parts[0].casefold() == "desktop" or name.endswith((".pyc", ".pyo"))):
        raise ValueError(f"Invalid resource path: {name!r}")
    source = root
    for part in parts:
        source = source / part
        if source.is_symlink():
            raise ValueError(f"Resource links are not permitted: {name!r}")
    if not source.is_file():
        raise ValueError(f"Missing resource or not a regular file: {name!r}")
    return source


def stage(root: Path, destination: Path) -> None:
    root = root.resolve(strict=True)
    manifest = regular_file(root, "desktop-resources.txt")
    names = manifest.read_text(encoding="utf-8").splitlines()
    if "task_monitor.py" not in names:
        raise ValueError("desktop-resources.txt must include task_monitor.py")
    normalized = {unicodedata.normalize("NFC", name).casefold() for name in names}
    if len(normalized) != len(names):
        raise ValueError("Duplicate or ambiguous resource path")
    sources = [regular_file(root, name) for name in names]
    # Refuse to package a local replacement for the stock demo.
    expected = {
        "examples/demo.json": "ec419062cec84b2c7bbbd831b314f208534e3d3b3301bd7062745d75ab7a09aa",
        "examples/development.json": "9061976fdfe2b8b3f47941fd557f73cf3ad9be8e254bce7ddcc58e402dc79a58",
    }
    for demo, digest in expected.items():
        if demo in names and sha256(sources[names.index(demo)].read_bytes()).hexdigest() != digest:
            raise ValueError("The bundled demo was modified. Use --input for project data.")
    destination.mkdir()
    for name, source in zip(names, sources):
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with source.open("rb") as src, target.open("xb") as dst:
            shutil.copyfileobj(src, dst)
        target.chmod(0o644)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: stage_resources.py NEW_DIRECTORY")
    try:
        stage(Path(__file__).resolve().parent.parent, Path(sys.argv[1]))
    except (OSError, ValueError) as exc:
        raise SystemExit(f"Resource staging failed: {exc}") from exc
