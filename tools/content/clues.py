"""Clue words for answers, so a player who describes an answer instead of naming it is asked "Did you mean ...?".

"spanish" or "that church in Barcelona" or "gaudi" on "a building that took 100 years to finish" means the Sagrada
Família. The game can't know that from the name alone. For each answer that is a named thing on Wikidata (matched by
its English label or alias), this collects:
  - its short description ("basilica in Barcelona, Spain") and what it is (instance of: basilica, church building);
  - where it is or comes from (country, located in, country of origin, citizenship), with the nationality word for a
    country (Spain -> spanish);
  - who made it (architect, author, director, performer, creator, developer, manufacturer, founder).
Words go to the answer as "k" (clue words). They never count an answer by themselves: validate.js only offers the
answer back as a question ("Did you mean Sagrada Família?"), at no cost, and the player confirms.

  python3 tools/content/clues.py [question ids...]     (default: the final set's questions with named answers)
Writes content/curated/clues/<id>.json (private): {answer: [clue words]}. Cached Wikidata answers make reruns fast.
"""
import json, os, re, sys, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wikilists as W
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
OUT = os.path.join(ROOT, "content", "curated", "clues")
SKIP_FORMATS = {"wordplay", "property", "lateral"}   # words and general things: a label lookup finds the wrong item ("Firefly" the TV show)
STOP = set("a an the of and or in on at to for from by with is was de la le el del di da van von der des du".split())
DEMONYM = {"spain": "spanish", "france": "french", "italy": "italian", "germany": "german", "united kingdom": "british", "england": "english",
  "scotland": "scottish", "wales": "welsh", "ireland": "irish", "united states of america": "american", "united states": "american", "canada": "canadian",
  "mexico": "mexican", "brazil": "brazilian", "argentina": "argentinian", "japan": "japanese", "china": "chinese", "india": "indian", "russia": "russian",
  "australia": "australian", "new zealand": "kiwi", "netherlands": "dutch", "belgium": "belgian", "switzerland": "swiss", "austria": "austrian",
  "sweden": "swedish", "norway": "norwegian", "denmark": "danish", "finland": "finnish", "iceland": "icelandic", "poland": "polish", "portugal": "portuguese",
  "greece": "greek", "turkey": "turkish", "egypt": "egyptian", "south korea": "korean", "north korea": "korean", "vietnam": "vietnamese", "thailand": "thai",
  "indonesia": "indonesian", "philippines": "filipino", "south africa": "south african", "nigeria": "nigerian", "kenya": "kenyan", "israel": "israeli",
  "iran": "iranian", "iraq": "iraqi", "saudi arabia": "saudi", "pakistan": "pakistani", "peru": "peruvian", "chile": "chilean", "colombia": "colombian",
  "cuba": "cuban", "jamaica": "jamaican", "czech republic": "czech", "hungary": "hungarian", "romania": "romanian", "ukraine": "ukrainian",
  "croatia": "croatian", "serbia": "serbian", "morocco": "moroccan", "ethiopia": "ethiopian", "cambodia": "cambodian", "nepal": "nepalese",
  "soviet union": "soviet", "kingdom of great britain": "british", "roman empire": "roman", "ancient rome": "roman", "ancient egypt": "egyptian",
  "ancient greece": "greek", "united arab emirates": "emirati", "singapore": "singaporean", "malaysia": "malaysian", "taiwan": "taiwanese", "hong kong": "hong kong"}
PROPS = {"P17": "country", "P131": "in", "P495": "origin", "P27": "citizen", "P84": "architect", "P50": "author", "P57": "director", "P175": "performer",
         "P170": "creator", "P178": "developer", "P176": "maker", "P112": "founder", "P31": "type", "P276": "location", "P19": "born"}
norm = lambda s: re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", __import__("unicodedata").normalize("NFKD", str(s)).encode("ascii", "ignore").decode().lower())).strip()

def words(s):
    return [w for w in norm(s).split() if w not in STOP and len(w) > 1 and not w.isdigit()]

def fetch(labels):
    """Best Wikidata item for each English label (the one with most sitelinks), with its description and properties.
    Two light queries: labels to items, then the items' properties (one row per value, no cross joins)."""
    vals = " ".join('"%s"@en' % l.replace("\\", "").replace('"', '') for l in labels)
    q1 = f"""SELECT ?l ?item ?links ?d WHERE {{ VALUES ?l {{ {vals} }}
  {{ ?item rdfs:label ?l }} UNION {{ ?item skos:altLabel ?l }}
  ?item wikibase:sitelinks ?links . FILTER(?links > 2)
  OPTIONAL {{ ?item schema:description ?d . FILTER(lang(?d)='en') }} }}"""
    try: rows = W.sparql(q1)
    except SystemExit: return {}
    best = {}
    for b in rows:
        l, n = b["l"]["value"], int(b["links"]["value"])
        if l not in best or n > best[l][0]: best[l] = (n, b["item"]["value"].rsplit("/", 1)[1], b.get("d", {}).get("value", ""))
    if not best: return {}
    items = " ".join("wd:" + v[1] for v in best.values())
    props = " ".join(f"(wdt:{p} '{v}')" for p, v in PROPS.items())
    q2 = f"""SELECT ?item ?k ?vl WHERE {{ VALUES ?item {{ {items} }} VALUES (?p ?k) {{ {props} }}
  ?item ?p ?v . ?v rdfs:label ?vl . FILTER(lang(?vl)='en') }}"""
    try: rows = W.sparql(q2)
    except SystemExit: rows = []
    byitem = collections.defaultdict(lambda: collections.defaultdict(list))
    for b in rows: byitem[b["item"]["value"].rsplit("/", 1)[1]][b["k"]["value"]].append(b["vl"]["value"])
    out = {}
    for l, (n, qid, d) in best.items():
        info = {k: "|".join(v[:4]) for k, v in byitem[qid].items()}
        if d: info["d"] = d
        out[l] = info
    return out

def clues_of(name, info):
    own = set(words(name)); out = []
    for k, v in info.items():
        for part in str(v).split("|"):
            p = norm(part)
            if not p: continue
            out += [w for w in words(p) if w not in own]
            if k in ("country", "origin", "citizen", "in", "location") and p in DEMONYM: out += DEMONYM[p].split()
    if info.get("d"):
        for m in re.finditer(r"(?:in|from|of) ([A-Z][\w ]+?)(?:,|$)", info["d"]):
            p = norm(m.group(1))
            if p in DEMONYM: out += DEMONYM[p].split()
    return list(dict.fromkeys(w for w in out if len(w) > 2))[:24]

def main(ids):
    os.makedirs(OUT, exist_ok=True)
    for qid in ids:
        f = os.path.join(ROOT, "content", "questions", qid + ".json")
        if not os.path.exists(f): continue
        q = json.load(open(f))
        if (q.get("format") or q.get("style")) in SKIP_FORMATS: continue
        out_f = os.path.join(OUT, qid + ".json")
        if os.path.exists(out_f) and "--again" not in sys.argv: continue
        # The best-known answers: people describe what they half-remember, not the obscure tail.
        names = [a["a"] for a in sorted(q["answers"], key=lambda a: -a.get("p", 0))[:300]]
        found = {}
        for i in range(0, len(names), 120):
            batch = names[i:i + 120]
            labels = {}
            for nm in batch:
                labels.setdefault(nm, nm)
                bare = re.sub(r"\s*\([^)]*\)", "", nm).strip()   # "Seven Nations Army (The White Stripes)" -> the title
                if bare and bare != nm: labels.setdefault(bare, nm)
            got = fetch(list(labels))
            for l, info in got.items():
                nm = labels.get(l)
                if nm and nm not in found: found[nm] = clues_of(nm, info)
        found = {k: v for k, v in found.items() if v}
        json.dump(found, open(out_f, "w"), ensure_ascii=False)
        print(f"{qid}: {len(found)} of {len(names)} answers have clue words", flush=True)

if __name__ == "__main__":
    ids = [a for a in sys.argv[1:] if not a.startswith("--")] or json.load(open(os.path.join(ROOT, "content", "editorial", "final-set.json")))["ids"]
    main(ids)
