import json,os,sys
d=os.environ['OUT_DIR']
e=json.load(open(d+'/express.json')); f=json.load(open(d+'/function.json'))
def diff(a,b,p=""):
    if type(a)!=type(b): return [f"{p}: {a!r} vs {b!r}"]
    if isinstance(a,dict):
        r=[]
        for k in sorted(set(a)|set(b)): r+=diff(a.get(k),b.get(k),p+"."+k)
        return r
    if isinstance(a,list):
        if len(a)!=len(b): return [f"{p}: len {len(a)} vs {len(b)}"]
        r=[]
        for i,(x,y) in enumerate(zip(a,b)): r+=diff(x,y,f"{p}[{i}]")
        return r
    return [] if a==b else [f"{p}: {a!r} vs {b!r}"]
bad=0
for k in e:
    d=diff(e[k],f.get(k))
    if d: bad+=1; print("DIFF",k, d[:5])
print(f"{len(e)-bad}/{len(e)} identical")
sys.exit(1 if bad or len(e) != len(f) else 0)
