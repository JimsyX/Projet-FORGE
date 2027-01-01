"""Alléger une forme en gardant ses points d'origine (images, os et expressions restent exacts)."""
import heapq, numpy as np
def decimate(P,T,U,target,imp=None,maxturn=.35):
    """T : triangles (sommets), U : triangles (coordonnées d'image). Fusionne un point sur son voisin, par coût croissant."""
    P=P.astype('f8'); T=T.astype(int).copy(); U=U.astype(int).copy(); n=len(P); imp=np.ones(n) if imp is None else imp
    # coutures d'image et bords : points à ne pas déplacer librement
    pairs=np.unique(np.stack([T.ravel(),U.ravel()],1),axis=0); cnt=np.bincount(pairs[:,0],minlength=n); seam=cnt>1
    uvof={}
    for a,b in pairs: uvof.setdefault(int(a),set()).add(int(b))
    E={}
    for t in T:
        for a,b in((t[0],t[1]),(t[1],t[2]),(t[2],t[0])): k=(min(a,b),max(a,b)); E[k]=E.get(k,0)+1
    edge=np.zeros(n,bool)
    for (a,b),c in E.items():
        if c!=2: edge[a]=edge[b]=True
    N=np.cross(P[T[:,1]]-P[T[:,0]],P[T[:,2]]-P[T[:,0]]); A=np.linalg.norm(N,axis=1); A[A==0]=1e-12; N/=A[:,None]
    pl=np.concatenate([N,-(N*P[T[:,0]]).sum(1,keepdims=True)],1); K=pl[:,:,None]*pl[:,None,:]*(A/2)[:,None,None]
    Q=np.zeros((n,4,4)); [np.add.at(Q,T[:,k],K) for k in range(3)]
    tri=[set() for _ in range(n)]
    for i,t in enumerate(T):
        for v in t: tri[v].add(i)
    alive=np.ones(len(T),bool); ver=np.zeros(n,int); H=[np.append(p,1) for p in P]
    def nb(u): 
        s=set()
        for i in tri[u]: s.update(int(x) for x in T[i])
        s.discard(u); return s
    def cost(u,v):
        q=Q[u]+Q[v]; h=H[v]; d=np.linalg.norm(P[u]-P[v]); return (float(h@q@h)+1e-7*d)*imp[u]*(1+d*2)
    heap=[]
    def push(u):
        if seam[u] or edge[u]: return
        best=min(((cost(u,v),v) for v in nb(u)),default=None)
        if best: heapq.heappush(heap,(best[0],u,best[1],ver[u]))
    for u in range(n):
        if tri[u]: push(u)
    left=len(T)
    while left>target and heap:
        c,u,v,k=heapq.heappop(heap)
        if k!=ver[u] or not tri[u]: continue
        if v not in nb(u): ver[u]+=1; push(u); continue
        com=nb(u)&nb(v); dead=[i for i in tri[u] if v in T[i]]
        ok=len(com)==len(dead)
        if ok:
            # l'image du point v vue du côté de u
            iu={int(U[i][list(T[i]).index(v)]) for i in dead}; ok=len(iu)==1
        if ok:
            for i in tri[u]:
                if v in T[i]: continue
                t=[v if x==u else x for x in T[i]]; m=np.cross(P[t[1]]-P[t[0]],P[t[2]]-P[t[0]]); l=np.linalg.norm(m)
                o=T[i]; m0=np.cross(P[o[1]]-P[o[0]],P[o[2]]-P[o[0]]); l0=np.linalg.norm(m0)
                if l<1e-9 or (l0>1e-9 and m@m0/(l*l0)<maxturn): ok=False; break
        if not ok:
            # on essaie le voisin suivant une seule fois, plus cher
            alt=sorted((cost(u,w),w) for w in nb(u) if w!=v)
            if c<1e8 and alt and ver[u]%7<3: ver[u]+=1; heapq.heappush(heap,(alt[0][0]*2+1e-9,u,alt[0][1],ver[u]))
            continue
        uvn=iu.pop()
        for i in list(tri[u]):
            if i in dead:
                alive[i]=False; left-=1
                for x in T[i]: tri[x].discard(i)
            else:
                j=list(T[i]).index(u); T[i][j]=v; U[i][j]=uvn; tri[v].add(i)
        tri[u]=set(); Q[v]+=Q[u]; imp[v]=max(imp[v],imp[u]*.9)
        for w in nb(v)|{v}: ver[w]+=1; push(w)
    return T[alive],U[alive]
