#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Inspect cached PokerNow logs: message type census + showdown format."""
import collections
import json
import re

CACHE = "output/logs_cache_pgl30I_R6QHVaOSjNRsEPH0u9.json"

logs = json.load(open(CACHE, encoding="utf-8"))
msg_types = collections.Counter()
shows = []
others = []
for n, entries in logs.items():
    for e in entries:
        m = e["msg"]
        if "shows" in m:
            shows.append((n, m))
        key = re.sub(r'"[^"]* @ [^"]*"', "P", m)
        key = re.sub(r"[\d]+", "N", key)
        msg_types[key[:80]] += 1

with open("output/_inspect.txt", "w", encoding="utf-8") as f:
    for k, v in msg_types.most_common(60):
        f.write(f"{v:5d} | {k}\n")
    f.write("\n=== show messages sample ===\n")
    for n, s in shows[:12]:
        f.write(f"#{n}: {s}\n")
    f.write(f"\ntotal hands cached: {len(logs)}\n")
print("done -> output/_inspect.txt")
