# -*- coding: utf-8 -*-
"""娱乐逻辑:连胜与 Bad Beat 判定(纯函数,便于单元测试)。

- 连胜:同一玩家连续赢下多手;达到 3 的倍数时触发「火热手感」事件
- Bad Beat:底池超过阈值,且在 turn 时领先的玩家最终没能赢下底池
"""
from __future__ import annotations

from game.engine.evaluator import cat_label

# 触发「火热手感」的连胜手数(3、6、9…)
STREAK_STEP = 3
# Bad Beat 只在底池超过该值时判定/播放特效
BADBEAT_POT_THRESHOLD = 10000
# 至少要有两对(turn 时的牌型)才算"领先被反超"
BADBEAT_MIN_CAT = 2


# ---------------------------------------------------------------- 连胜
def update_streaks(streaks: dict[int, int], winner_pids, all_pids,
                   protected_pids=()) -> dict[int, int]:
    """赢家连胜 +1;protected_pids(未投入筹码弃牌/未参与)保留原连胜,其余清零。"""
    winners = {int(p) for p in (winner_pids or ())}
    protected = {int(p) for p in (protected_pids or ())}
    out: dict[int, int] = {}
    for pid in {int(p) for p in (all_pids or ())} | winners:
        if pid in winners:
            out[pid] = int(streaks.get(pid, 0)) + 1
        elif pid in protected:
            out[pid] = int(streaks.get(pid, 0))
        else:
            out[pid] = 0
    return out


def streak_events(streaks: dict[int, int], names: dict[int, str],
                  step: int = STREAK_STEP, only_pids=None) -> list[dict]:
    """连胜达到 step 之后,每赢一手都发一条事件(3、4、5…都会播报)。"""
    only = {int(p) for p in only_pids} if only_pids is not None else None
    out = []
    for pid, n in sorted(streaks.items()):
        if only is not None and int(pid) not in only:
            continue
        if n and step > 0 and n >= step:
            out.append({
                "t": "streak",
                "pid": int(pid),
                "name": str(names.get(pid, "")),
                "streak": int(n),
                "label": f"火热手感 ×{n}",
            })
    return out


# ---------------------------------------------------------------- Bad Beat
def detect_bad_beat(hand, winners, players, threshold: int = BADBEAT_POT_THRESHOLD):
    """turn 时领先、最终却没赢下底池 -> 返回 bad beat 描述,否则 None。

    - 只看摊牌且公共牌已发完(5 张)的手牌
    - 用 turn 时的 4 张公共牌评估每位未弃牌玩家的最佳牌型
    - 只有在 turn 领先者牌型 ≥ 两对时才认定,避免把"高牌互扔"当 bad beat
    """
    try:
        if hand is None or not getattr(hand, "went_to_showdown", False):
            return None
        if len(getattr(hand, "board", []) or []) < 5:
            return None
        pot = int(hand.pot_total())
        if pot <= int(threshold):
            return None
        winner_pids = {int(p) for p in (winners or ())}
        if not winner_pids:
            return None
        turn_board = list(hand.board)[:4]
        ranks: dict[int, tuple] = {}
        finals: dict[int, tuple] = {}
        for p in hand.players.values():
            if p.folded or not p.hole:
                continue
            if len(p.hole) + len(turn_board) < 5:
                continue
            ranks[p.pid] = _best(p.hole + turn_board)
            if len(p.hole) + len(hand.board) >= 5:
                finals[p.pid] = _best(p.hole + list(hand.board))
        if not ranks:
            return None
        leader_pid = max(ranks, key=lambda pid: ranks[pid])
        if leader_pid in winner_pids:
            return None
        turn_best = ranks[leader_pid]
        if int(turn_best[0]) < BADBEAT_MIN_CAT:
            return None
        win_pid = next(iter(winner_pids))
        win_best = finals.get(win_pid)
        return {
            "t": "badbeat",
            "pid": int(leader_pid),
            "name": str(players.get(leader_pid, "")),
            "pot": pot,
            "lost_to_pid": int(win_pid),
            "lost_to": str(players.get(win_pid, "")),
            "cat_turn": cat_label(turn_best),
            "cat_final": cat_label(win_best) if win_best else "",
        }
    except Exception:                                  # noqa: BLE001
        return None


def _best(cards):
    from game.engine.evaluator import best7_combo
    return best7_combo(cards)[0]
def river_comeback(hand, winners, min_cat: int = 1):
    """河牌反杀:turn 领先者最终没赢下 -> {winner, loser, cat_turn, cat_final}。

    与 detect_bad_beat 的区别:不看底池大小(称号需要统计所有河杀),
    但要求 turn 领先者至少有一对,避免把"高牌互啄"算成反杀。
    """
    try:
        if hand is None or not getattr(hand, "went_to_showdown", False):
            return None
        board = list(getattr(hand, "board", []) or [])
        if len(board) < 5:
            return None
        winner_pids = {int(p) for p in (winners or ())}
        if not winner_pids:
            return None
        turn_board = board[:4]
        ranks: dict[int, tuple] = {}
        for p in hand.players.values():
            if p.folded or not p.hole or len(p.hole) + 4 < 5:
                continue
            ranks[p.pid] = _best(p.hole + turn_board)
        if not ranks:
            return None
        leader = max(ranks, key=lambda pid: ranks[pid])
        if leader in winner_pids:
            return None
        if int(ranks[leader][0]) < min_cat:
            return None
        win_pid = next(iter(winner_pids))
        win_player = hand.players.get(win_pid)
        final_best = _best(win_player.hole + board) if win_player else None
        return {
            "winner": int(win_pid),
            "loser": int(leader),
            "cat_turn": cat_label(ranks[leader]),
            "cat_final": cat_label(final_best) if final_best else "",
        }
    except Exception:                                  # noqa: BLE001
        return None