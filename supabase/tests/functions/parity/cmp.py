"""Compares the reports function's answers (OUT_DIR/function.json) with the
API server's answers recorded before it was removed (express-reference.json).
Cases that depend on today's date (listed in the reference) are compared by
shape only (keys and value types); every other answer must match exactly."""
import json, os, sys
here = os.path.dirname(os.path.abspath(__file__))
ref = json.load(open(os.path.join(here, "express-reference.json")))
e = ref["answers"]
f = json.load(open(os.environ["OUT_DIR"] + "/function.json"))
def diff(a, b, p="", shape=False):
    if type(a) != type(b) and not (shape and {type(a), type(b)} <= {int, float}): return [f"{p}: {a!r} vs {b!r}"]
    if isinstance(a, dict):
        r = []
        for k in sorted(set(a) | set(b)): r += diff(a.get(k), b.get(k), p + "." + k, shape)
        return r
    if isinstance(a, list):
        if shape: return diff(a[0], b[0], p + "[0]", shape) if a and b else []
        if len(a) != len(b): return [f"{p}: len {len(a)} vs {len(b)}"]
        r = []
        for i, (x, y) in enumerate(zip(a, b)): r += diff(x, y, f"{p}[{i}]")
        return r
    return [] if shape or a == b else [f"{p}: {a!r} vs {b!r}"]
bad = exact = shaped = 0
for k in e:
    loose = k.split(" ", 1)[1] in ref["dateDependent"]
    d = diff(e[k], f.get(k), shape=loose)
    if loose: shaped += 1
    else: exact += 1
    if d: bad += 1; print("DIFF", k, d[:5])
print(f"{len(e) - bad}/{len(e)} match the recorded API server answers ({exact} exactly, {shaped} by shape only: they depend on today's date)")
sys.exit(1 if bad or len(e) != len(f) else 0)
