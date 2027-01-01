"""Load a reviewed Python module from its actual source package."""
import importlib
import json
import sys
from pathlib import Path

req = json.load(sys.stdin)
root = Path.cwd()
file = root / req["file"]
base = root / (req.get("base") or ".")
parts = list(file.relative_to(base).with_suffix("").parts)
if parts[-1] == "__init__":
    parts.pop()
if not parts or not all(name.isidentifier() for name in parts):
    raise ValueError("bad module path")
if req.get("isolated"):
    sys.path.insert(0, str(root / ".rsprout-python"))
sys.path.insert(0, str(base))
module = importlib.import_module(".".join(parts))
if Path(module.__file__).resolve() != file.resolve():
    raise ValueError("wrong import location")
function = getattr(module, req["exported"])
json.dump([function(*args) for args in req["batch"]], sys.stdout, allow_nan=False)
