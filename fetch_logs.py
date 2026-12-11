#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Fetch & cache all hand logs for a PokerNow game."""
import json
import os
import sys
import time

import pokernow_stats as ps

GID = sys.argv[1] if len(sys.argv) > 1 else "pgl30I_R6QHVaOSjNRsEPH0u9"
OUT = "output"
CACHE = os.path.join(OUT, f"logs_cache_{GID}.json")

if os.path.exists(CACHE):
    print(f"cache exists: {CACHE}")
    sys.exit(0)

nums = ps.fetch_hand_numbers(GID)
print(f"{len(nums)} hands to fetch")
all_logs = {}
for i, n in enumerate(nums, 1):
    entries = ps.fetch_hand_log(GID, n)
    all_logs[str(n)] = entries
    if i % 20 == 0 or i == len(nums):
        print(f"  fetched {i}/{len(nums)}")
    time.sleep(0.25)

with open(CACHE, "w", encoding="utf-8") as f:
    json.dump(all_logs, f, ensure_ascii=False)
print(f"saved -> {CACHE}")
