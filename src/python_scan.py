"""Extract small, self-contained Python functions and literal examples.

Only source text crosses the scanner boundary. No project imports, discovery
hooks, test runners, annotation evaluation or execution of project statements.
"""
import ast
import doctest
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import PurePosixPath

BUILTINS = set("abs all any bool dict enumerate float int len list max min range "
               "reversed round sorted str sum tuple zip".split())
METHODS = set("capitalize casefold center count endswith find index isalnum isalpha "
              "isascii isdecimal isdigit islower isnumeric isspace istitle isupper "
              "join lower lstrip partition removeprefix removesuffix replace rfind "
              "rindex rpartition rsplit rstrip split splitlines startswith strip "
              "swapcase title upper zfill append copy extend get items keys pop "
              "reverse sort values".split())
ALLOWED = (
    ast.Return, ast.Assign, ast.AugAssign, ast.If, ast.For, ast.Break, ast.Continue,
    ast.Expr, ast.Pass, ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.Compare, ast.IfExp,
    ast.Constant, ast.List, ast.Tuple, ast.Dict, ast.Subscript, ast.Slice, ast.Name,
    ast.ListComp, ast.DictComp, ast.GeneratorExp, ast.comprehension, ast.Load,
    ast.Store, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow,
    ast.UAdd, ast.USub, ast.Not, ast.And, ast.Or, ast.Eq, ast.NotEq, ast.Gt, ast.Lt,
    ast.GtE, ast.LtE, ast.Is, ast.IsNot, ast.In, ast.NotIn,
)
INVALID = (SyntaxError, ValueError, RecursionError, OverflowError, TypeError)
MAX_EXAMPLES = 48


class Bindings(ast.NodeVisitor):
    """Find names bound in one scope, including aliases that shadow imports."""

    def __init__(self, body):
        self.names = Counter()
        for statement in body:
            self.visit(statement)

    def visit_FunctionDef(self, node):
        self.names[node.name] += 1

    visit_AsyncFunctionDef = visit_ClassDef = visit_FunctionDef

    def visit_alias(self, node):
        self.names[node.asname or node.name.split('.')[0]] += 1

    def visit_Name(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)):
            self.names[node.id] += 1

    def visit_ExceptHandler(self, node):
        if node.name:
            self.names[node.name] += 1
        self.generic_visit(node)

    def visit_ListComp(self, node):
        pass  # comprehension targets have their own scope

    visit_SetComp = visit_DictComp = visit_GeneratorExp = visit_Lambda = visit_ListComp


def target_names(target):
    if isinstance(target, ast.Name):
        return {target.id}
    if isinstance(target, (ast.List, ast.Tuple)):
        return {name for part in target.elts for name in target_names(part)}
    raise ValueError("nonlocal assignment")


class Body(ast.NodeVisitor):
    """Conservative eligibility filter, not a replacement for runtime limits."""

    def __init__(self, names, blocked):
        self.names = names
        self.builtins = BUILTINS - blocked - names

    def generic_visit(self, node):
        if not isinstance(node, ALLOWED):
            raise ValueError("unsupported " + type(node).__name__)
        if isinstance(node, ast.Pow):
            # Only small, explicit powers pass visit_BinOp.
            return
        if isinstance(node, ast.Constant):
            check_scalar(node.value)
        super().generic_visit(node)

    def visit_BinOp(self, node):
        if isinstance(node.op, ast.Pow) and not (
            isinstance(node.right, ast.Constant) and
            type(node.right.value) is int and 0 <= node.right.value <= 8
        ):
            raise ValueError("unbounded power")
        self.generic_visit(node)

    def visit_AugAssign(self, node):
        if isinstance(node.op, ast.Pow):
            raise ValueError("augmented power")
        self.generic_visit(node)

    def visit_Name(self, node):
        if node.id not in self.names or node.id.startswith("__"):
            raise ValueError("external or reserved name")

    def visit_Call(self, node):
        if isinstance(node.func, ast.Attribute) and node.func.attr in METHODS:
            self.visit(node.func.value)
        elif not (isinstance(node.func, ast.Name) and node.func.id in self.builtins):
            raise ValueError("unsupported call")
        for arg in node.args:
            self.visit(arg)
        for keyword in node.keywords:
            if keyword.arg not in {"reverse", "start", "stop", "step", "ndigits", "maxsplit", "sep", "end"}:
                raise ValueError("unsupported keyword")
            self.visit(keyword.value)

    def visit_ListComp(self, node):
        old = self.names, self.builtins
        for clause in node.generators:
            if clause.is_async:
                raise ValueError("async comprehension")
            self.visit(clause.iter)
            names = target_names(clause.target)
            self.names = self.names | names
            self.builtins = self.builtins - names
            for cond in clause.ifs:
                self.visit(cond)
        if isinstance(node, ast.DictComp):
            self.visit(node.key)
            self.visit(node.value)
        else:
            self.visit(node.elt)
        self.names, self.builtins = old

    visit_GeneratorExp = visit_DictComp = visit_ListComp


def check_scalar(value):
    if value is None or type(value) is bool:
        return value
    if type(value) is str and len(value.encode()) <= 8192:
        return value
    if type(value) is int and abs(value) < 2 ** 53:
        return value
    if type(value) is float and math.isfinite(value):
        return value
    raise ValueError("unsupported scalar")


def literal(node, depth=0):
    if depth > 8:
        raise ValueError("deep literal")
    if isinstance(node, ast.Constant):
        return check_scalar(node.value)
    if isinstance(node, ast.UnaryOp) and isinstance(node.operand, ast.Constant):
        value = node.operand.value
        if type(value) in (int, float) and isinstance(node.op, (ast.USub, ast.UAdd)):
            return check_scalar(-value if isinstance(node.op, ast.USub) else value)
    if isinstance(node, ast.List) and len(node.elts) <= 256:
        return [literal(x, depth + 1) for x in node.elts]
    if isinstance(node, ast.Dict) and len(node.keys) <= 128:
        result = {}
        for key, val in zip(node.keys, node.values):
            name = literal(key, depth + 1)
            if type(name) is not str or name in result or name in {"__proto__", "constructor", "prototype"}:
                raise ValueError("unsupported key")
            result[name] = literal(val, depth + 1)
        return result
    raise ValueError("expected literal")


def example(call, expected, name, file, line):
    if (not isinstance(call, ast.Call) or not isinstance(call.func, ast.Name)
            or call.func.id != name or call.keywords):
        raise ValueError("not a direct positional call")
    return dict(args=[literal(a) for a in call.args], expected=literal(expected),
                file=file, line=line)


def doc_examples(fn, file):
    doc = ast.get_docstring(fn, clean=False)
    if not doc or ">>>" not in doc or len(doc) > 32768:
        return []
    examples = []
    for case in doctest.DocTestParser().get_examples(doc):
        if case.options or case.exc_msg or not case.want.strip():
            continue
        try:
            call = ast.parse(case.source.strip(), mode="eval").body
            expected = ast.parse(case.want.strip(), mode="eval").body
            examples.append(example(call, expected, fn.name, file, fn.body[0].lineno + case.lineno))
        except INVALID:
            continue
    return examples


def pytest_examples(tree, file, names, paths, examples):
    imports = {}
    for node in tree.body:
        if not isinstance(node, ast.ImportFrom):
            continue
        base = PurePosixPath(file).parts[:-1]
        if node.level > len(base):
            continue
        prefix = base[:len(base) - node.level + 1] if node.level else ()
        module = PurePosixPath(*prefix, *(node.module or "").split("."))
        roots = [module] if node.level else [module, "src" / module]
        matches = {str(p) for root in roots for p in (root.with_suffix(".py"), root / "__init__.py")} & paths
        if len(matches) == 1:
            for item in node.names:
                alias = item.asname or item.name
                if names[alias] == 1:
                    imports[alias] = (next(iter(matches)), item.name)
    for test in tree.body:
        if not (isinstance(test, ast.FunctionDef) and test.name.startswith("test_")
                and not test.decorator_list and names[test.name] == 1 and not list(ast.iter_child_nodes(test.args))):
            continue
        shadows = Bindings(test.body).names
        for statement in test.body:
            if not isinstance(statement, ast.Assert):
                continue
            eq = statement.test
            if not (isinstance(eq, ast.Compare) and len(eq.ops) == 1 and isinstance(eq.ops[0], ast.Eq)):
                continue
            call = eq.left
            if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Name):
                continue
            alias = call.func.id
            if alias in imports and not shadows[alias]:
                try:
                    examples[imports[alias]].append(example(call, eq.comparators[0], alias, file, statement.lineno))
                except INVALID:
                    continue


def candidate(fn, file, names):
    args = fn.args
    params = [arg.arg for arg in args.posonlyargs + args.args]
    if (fn.decorator_list or args.kwonlyargs or args.vararg or args.kwarg or args.defaults
            or not 1 <= len(params) <= 12 or len(set(params)) != len(params)
            or getattr(fn, "type_params", None) or names[fn.name] != 1
            or any(not p.isascii() or p.startswith("__") or p in {"prototype", "constructor"} for p in params)):
        raise ValueError("unsupported signature or shadowed definition")
    if ast.get_docstring(fn, clean=False) is not None:
        fn.body = fn.body[1:]
    fn.returns = None
    for arg in args.posonlyargs + args.args:
        arg.annotation = None
    if sum(1 for _ in ast.walk(fn)) > 1200 or not any(isinstance(n, ast.Return) for n in ast.walk(fn)):
        raise ValueError("large function or no return")
    scope = Body(set(params) | set(Bindings(fn.body).names), set(names))
    for stmt in fn.body:
        scope.visit(stmt)
    code = ast.unparse(fn)
    if len(code) > 16384:
        raise ValueError("function too large")
    return dict(name=fn.name, exported=fn.name, file=file, line=fn.lineno, params=params, code=code)


def native_candidate(fn, file, names):
    args = fn.args
    all_args = args.posonlyargs + args.args
    required = all_args[:len(all_args) - len(args.defaults)]
    if (not 1 <= len(required) <= 5 or fn.decorator_list or names[fn.name] != 1
            or any(v is None for v in args.kw_defaults)
            or not any(isinstance(n, ast.Return) for n in ast.walk(fn))):
        raise ValueError("not a public value function")
    return dict(name=fn.name, exported=fn.name, file=file, line=fn.lineno,
                base="src" if file.startswith("src/") else None,
                params=[a.arg for a in required],
                hints=[getattr(a.annotation, "id", "") for a in required])


def scan(files, auto=False):
    paths = set(files)
    functions, skipped, examples = {}, [], defaultdict(list)
    for file, source in sorted(files.items()):
        try:
            if len(source) > 262144 or len(source.splitlines()) > 10000:
                raise ValueError("source too large")
            tree = ast.parse(source)
            names = Bindings(tree.body).names
            if names["*"]:
                raise ValueError("ambiguous wildcard imports")
            filename = PurePosixPath(file).name
            if filename.startswith("test_") or filename.endswith("_test.py"):
                pytest_examples(tree, file, names, paths, examples)
                continue
        except INVALID as exc:
            skipped.append(dict(file=file, reason="unsupported Python module (" + type(exc).__name__ + ")"))
            continue
        for fn in tree.body:
            if not isinstance(fn, ast.FunctionDef) or fn.name.startswith("_") or not fn.name.isascii():
                continue
            key = file, fn.name
            try:
                cases = doc_examples(fn, file)
                functions[key] = (native_candidate if auto else candidate)(fn, file, names)
                examples[key].extend(cases)
            except INVALID as exc:
                reason = str(exc) if type(exc) is ValueError and len(str(exc)) < 90 else "unsupported function"
                skipped.append(dict(file=file, reason=fn.name + ": " + reason))
    candidates = []
    for key, item in functions.items():
        cases = [case for case in examples[key] if len(case["args"]) == len(item["params"])]
        if not auto and not 1 <= len(cases) <= MAX_EXAMPLES:
            skipped.append(dict(file=item["file"], reason=item["name"] + ": expected 1–48 literal examples"))
            continue
        candidates.append(dict(**item, examples=cases[:MAX_EXAMPLES]))
    return dict(candidates=candidates, skipped=skipped)


if __name__ == "__main__":
    json.dump(scan(dict(json.load(sys.stdin)), "--auto" in sys.argv), sys.stdout, allow_nan=False, separators=(",", ":"))
