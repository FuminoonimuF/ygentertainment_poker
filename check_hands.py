#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Dump raw messages of specific cached hands."""
import json
import sys

CACHE = "output/logs_cache_pgl30I_R6QHVaOSjNRsEPH0u9.json"
logs = json.load(open(CACHE, encoding="utf-8"))
out = []
for n in sys.argv[1:]:
    out.append(f"===== HAND #{n} =====")
    for e in logs[n]:
        out.append(e["msg"])
with open("output/_check_hands.txt", "w", encoding="utf-8") as f:
    f.write("\n".join(out))
print("ok")
