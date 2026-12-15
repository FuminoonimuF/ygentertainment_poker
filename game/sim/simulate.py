# -*- coding: utf-8 -*-
"""无头模拟器:用随机 Bot 打 N 手,校验筹码守恒/账目结算,输出样例对局日志。

用法:
    python3 -m game.sim.simulate --hands 200 --players 5 --bb 10 --buy-cap 3000
"""
from __future__ import annotations

import argparse
import json
import os
import random
import sys

_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from game.engine.table import Table, TableSettings  # noqa: E402


def bot_act(hand, rng: random.Random, agree_rit=True):
    while hand.state in ("betting", "rit"):
        if hand.state == "rit":
            for p in hand.active():
                if p.rit_choice is None:
                    hand.set_rit(p.pid, agree_rit)
            continue
        pid = hand.action_on
        legal = hand.legal(pid)
        choices, weights = ["fold", "check", "call"], [2, 8, 6]
        if "raise" in legal:
            choices += ["raise_to", "raise_to"]
            weights += [4, 2]
        act = rng.choices(choices, weights=weights, k=1)[0]
        if act == "check" and not legal.get("check"):
            act = "call" if legal.get("call") else "fold"
        if act == "call" and legal.get("call", 0) <= 0:
            act = "check" if legal.get("check") else "fold"
        if act == "raise_to":
            lo = legal["raise"]["min_to"]
            hi = legal["raise"]["max_to"]
            hand.act(pid, "raise_to", rng.choice([lo, min(hi, lo * 2)]))
        else:
            hand.act(pid, act)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hands", type=int, default=200)
    ap.add_argument("--players", type=int, default=5)
    ap.add_argument("--bb", type=int, default=10)
    ap.add_argument("--buy-cap", type=int, default=3000)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--stack-bb", type=int, default=100,
                    help="初始买入折合多少 BB(浅筹码更易触发全下跑马)")
    ap.add_argument("--json", default="")
    args = ap.parse_args()

    prev_net = {"p%d" % i: (1000 - i * 400) for i in range(1, args.players + 1)}
    t = Table(TableSettings(bb=args.bb, buy_cap=args.buy_cap,
                            min_buy=args.bb),
              prev_day_net=prev_net)
    for i in range(1, args.players + 1):
        t.sit(i, "Player%d" % i, "p%d" % i)
    t.assign_seats(t.seating_order(list(range(1, args.players + 1))))
    for i in range(1, args.players + 1):
        t.buyin(i, args.bb * args.stack_bb)

    rng = random.Random(args.seed)
    played = rit_hands = 0
    for _ in range(args.hands):
        if len([p for p in t.players.values() if p.stack > 0]) < 2:
            for i in range(1, args.players + 1):
                p = t.players[i]
                if (p.total_buyin + args.bb * args.stack_bb
                        <= t.settings.buy_cap):
                    t.buyin(i, args.bb * args.stack_bb)   # 破产自动补码(受上限约束)
            if len([p for p in t.players.values() if p.stack > 0]) < 2:
                break
        hand = t.start_hand()
        before = {p.pid: p.stack for p in hand.players.values()}
        bot_act(hand, rng, agree_rit=rng.random() < 0.5)
        if not hand.chips_ok():
            raise SystemExit("筹码不守恒!hand=%s" % hand.hand_id)
        hist = t.commit_hand(hand)
        if hist["two_runs"]:
            rit_hands += 1
        played += 1

    rows = t.settlement()
    print("=" * 66)
    print(f"模拟完成:{played} 手 / {args.players} 人 / BB={args.bb} / "
          f"跑马两次 {rit_hands} 手")
    total_net = sum(r["net"] for r in rows.values())
    print(f"净盈亏合计 = {total_net}(应恒为 0)")
    for pid, r in sorted(rows.items()):
        print(f"  座位{rows[pid].get('name',''):>8} 买入{r['buyin']:>6} "
              f"卖出{r['buyout']:>6} 净{r['net']:>+7}")
    log = t.export_log()
    log["prev_day_net"] = prev_net
    out = args.json or os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                    "last_log.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(log, f, ensure_ascii=False, indent=1)
    print(f"对局日志已写入:{out}({os.path.getsize(out)/1024:.1f}KB)")
    sample = t.hands[-1]
    print("最后一手摘要:", json.dumps(
        {"players": [(p["seat"], p["hole"], p["folded"]) for p in sample["players"]],
         "board": sample["board"], "two_runs": sample["two_runs"],
         "pots": sample["pots"]}, ensure_ascii=False)[:400], "…")


if __name__ == "__main__":
    main()
