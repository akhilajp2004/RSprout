"""Run one reviewed RSprout function per request, never a project module.

The AST allowlist and best-effort resource limits are defense in depth. Run
only trusted code, with a wall-clock timeout enforced by the calling process.
"""
import ast
import builtins
import importlib.util
import json
import math
import os
import sys

RESULT_BYTES = 64 * 1024
INPUT_BYTES = 4 * 1024 * 1024
MAX_INTEGER = 2 ** 53 - 1


def limit_resources():
    try:
        import resource
    except ImportError:
        return
    for name, size in (("RLIMIT_CPU", 2), ("RLIMIT_AS", 256 * 1024 * 1024)):
        if not hasattr(resource, name):
            continue
        key = getattr(resource, name)
        try:
            soft, hard = resource.getrlimit(key)
            limit = min([size] + [v for v in (soft, hard) if v != resource.RLIM_INFINITY])
            resource.setrlimit(key, (limit, limit))
        except (ValueError, OSError):
            # Some platforms expose the constant but do not implement the cap.
            pass


def load_scanner():
    # -I deliberately excludes the project and script directory from sys.path.
    sys.dont_write_bytecode = True
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "python_scan.py")
    spec = importlib.util.spec_from_file_location("python_scan", path)
    scanner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(scanner)
    return scanner


def validate(value, budget, depth=0):
    """Bound work even on cyclic and heavily shared Python results."""
    if depth > 32 or budget < 1:
        raise ValueError("value too large")
    budget -= 1
    kind = type(value)
    if kind is str:
        if len(value) > budget or len(value.encode("utf-8")) > budget:
            raise ValueError("string too large")
        budget -= len(value.encode("utf-8"))
    elif kind is list:
        for item in value:
            budget = validate(item, budget, depth + 1)
    elif kind is dict:
        for key, item in value.items():
            if type(key) is not str or key in {"__proto__", "constructor", "prototype"}:
                raise ValueError("unsupported key")
            budget = validate(key, budget, depth + 1)
            budget = validate(item, budget, depth + 1)
    elif kind is int:
        if abs(value) > MAX_INTEGER:
            raise ValueError("inexact integer")
    elif kind is float:
        if not math.isfinite(value) or (value.is_integer() and abs(value) > MAX_INTEGER):
            raise ValueError("nonportable number")
    elif kind is not bool and value is not None:
        raise ValueError("non-JSON value")
    return budget


def run(request):
    code, name, batch = request["code"], request["name"], request["batch"]
    if not isinstance(code, str) or len(code) > 16384 or not isinstance(batch, list) or len(batch) > 128:
        raise ValueError("bad request")
    scanner = load_scanner()
    tree = ast.parse(code)
    if len(tree.body) != 1 or not isinstance(tree.body[0], ast.FunctionDef):
        raise ValueError("expected one function")
    fn = tree.body[0]
    if fn.name != name or name.startswith("_") or not name.isascii():
        raise ValueError("unexpected function")
    # candidate strips docstrings and annotations in place. Compile this
    # validated tree, never the original text or a project import.
    info = scanner.candidate(fn, "tool.py", scanner.Bindings(tree.body).names)
    program = compile(tree, "<rsprout>", "exec")
    results = []
    for args in batch:
        if type(args) is not list or len(args) != len(info["params"]):
            raise ValueError("expected positional arguments")
        validate(args, INPUT_BYTES)
        scope = {"__builtins__": {b: getattr(builtins, b) for b in scanner.BUILTINS}}
        exec(program, scope)
        result = scope[name](*args)
        validate(result, RESULT_BYTES)
        encoded = json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
        if len(encoded) > RESULT_BYTES:
            raise ValueError("response too large")
        results.append(encoded)
    return b"[" + b",".join(results) + b"]"


if __name__ == "__main__":
    try:
        limit_resources()
        payload = sys.stdin.buffer.read(INPUT_BYTES + 1)
        if len(payload) > INPUT_BYTES:
            raise ValueError("request too large")
        sys.stdout.buffer.write(run(json.loads(payload)))
    except Exception as exc:
        # Avoid exposing source, arguments, local paths, or raw exception text.
        sys.exit("Python tool failed (" + type(exc).__name__ + ")")
