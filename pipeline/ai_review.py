# -*- coding: utf-8 -*-
"""AI 复盘:调用 Claude(Anthropic Messages API)对单局做逐手分析。

设计要点
--------
- **全局仅分析一次**:点击即向 ai_reviews 表写入 status=running 的行,
  任何用户再点(或重复请求)都会被拒绝;成功后 status=done 永久锁定。
  仅 status=failed 时允许重试(分析未产出,不算已分析)。
- **内容入库**:markdown 全文 + 每人针对性建议(advice_json)都存
  ai_reviews 表,前端「AI复盘文档」tab 直接读库展示。
- 凭证/网关全部走环境变量(anthropic SDK 自动识别):
    ANTHROPIC_API_KEY 或 ANTHROPIC_AUTH_TOKEN   二选一,必填
    ANTHROPIC_BASE_URL                          可选,自建/代理网关
    POKER_AI_MODEL                              可选,默认 claude-opus-5-5
"""
from __future__ import annotations

import json
import logging
import os
import re

from . import db

log = logging.getLogger("pokersvc.ai")

DEFAULT_MODEL = "claude-opus-5-5"

SYSTEM_PROMPT = """\
你是一位职业德州扑克教练,擅长根据 PokerNow 家庭局的逐手数据做复盘。
用户会给你一局牌的完整结构化数据:对局元信息、每位玩家的本局 HUD 统计、
以及逐手明细(每手各玩家的投入/净盈亏/动作标记/摊牌牌力)。

请写一份中文 Markdown 复盘文档,严格遵守以下结构(标题层级和文字保持完全一致):

# AI 复盘
## 一、对局总览
(整体节奏、松紧程度、盈亏分布、桌况动态,2-4 段)
## 二、关键牌局点评
(挑 3-6 手最能说明问题的手牌,用 `### 第N手` 作小标题,结合具体动作、
底池、牌面和摊牌结果点评打法对错,给出更优线路)
## 三、每人针对性建议
(对数据中的**每一位玩家**都要有一个 `### 玩家昵称` 小节,昵称必须与数据
中完全一致;每人 3-6 条 `- ` 开头的建议,必须针对该玩家本局的具体数据
和具体手牌,引用真实数字/手数,不要泛泛而谈)

要求:
- 只输出 Markdown 正文,不要代码块包裹,不要额外寒暄。
- 所有结论必须基于给定数据,不得编造不存在的玩家或手牌。
- 建议要具体可执行(如「VPIP 72% 过松,前位弃掉 XX 类牌」),
  并区分输钱玩家的问题与赢钱玩家可保持/精进之处。
"""


# --------------------------------------------------------------------------- #
# 上下文构建
# --------------------------------------------------------------------------- #

def _flags(r) -> str:
    """把 hand_players 一行的 HUD 事件压成紧凑标记。"""
    f = []
    if r["vpip"]:
        f.append("入池")
    if r["pfr"]:
        f.append("翻前加注")
    if r["threebet"]:
        f.append("3Bet")
    if r["saw_flop"]:
        f.append("看翻牌")
    if r["cbet"]:
        f.append("CBet")
    if r["wtsd"]:
        f.append("到摊牌")
    if r["allin"]:
        f.append("ALLIN")
    if not f and r["folds"]:
        f.append("弃牌")
    return ",".join(f) or "未参与"


def build_context(conn, gid: str) -> str | None:
    """把该局数据拼成给模型的单条 user 消息文本。"""
    g = conn.execute("SELECT * FROM games WHERE gid=?", (gid,)).fetchone()
    if not g:
        return None
    stats = [dict(r) for r in conn.execute(
        "SELECT * FROM game_player_stats WHERE gid=? ORDER BY net_ledger DESC",
        (gid,)).fetchall()]

    out = []
    out.append("# 对局元信息")
    out.append(f"- gid: {gid}")
    out.append(f"- 日期: {g['game_date']}  时间: {g['started_at']} ~ "
               f"{g['ended_at'] or '?'} (UTC+8)")
    out.append(f"- 总手数: {g['total_hands']}  盲注: {g['blinds'] or '未知'}  "
               f"总买入: {g['total_buyin']:,.0f}")
    out.append(f"- 手牌日志: {'已抓取' if g['has_hand_logs'] else '未抓取(仅账本)'}")
    out.append("")

    out.append("# 每位玩家本局统计")
    out.append("格式: 昵称 | 手数 | 净盈亏 | 买入/重买 | VPIP% | PFR% | 3Bet% "
               "| AF | CBet% | WTSD% | W$SD% | bb/100 | 规则形象")
    for s in stats:
        out.append(
            f"- {s['nick']} | {s['hands']}手 | {s['net_ledger']:+,.0f} "
            f"| 买入{s['buyin']:,.0f}/重买{s['rebuys']} "
            f"| VPIP {_pct(s['vpip_pct'])} | PFR {_pct(s['pfr_pct'])} "
            f"| 3Bet {_pct(s['threebet_pct'])} | AF {_num(s['af'])} "
            f"| CBet {_pct(s['cbet_pct'])} | WTSD {_pct(s['wtsd_pct'])} "
            f"| W$SD {_pct(s['wsd_pct'])} | bb/100 {_num(s['bb100'])} "
            f"| {s['image'] or '-'}")
    out.append("")

    hands = conn.execute(
        "SELECT * FROM hands WHERE gid=? ORDER BY hand_number",
        (gid,)).fetchall()
    if hands:
        out.append("# 逐手明细")
        out.append("每行一手:`#手号 时间 底池 牌面 | 各玩家: 净盈亏(动作标记)"
                   "[摊牌手牌→牌力 胜/负]` ,行尾标注赢家。")
        hp_rows = conn.execute(
            "SELECT * FROM hand_players WHERE gid=? ORDER BY hand_number",
            (gid,)).fetchall()
        by_hand: dict[int, list] = {}
        for r in hp_rows:
            by_hand.setdefault(r["hand_number"], []).append(r)
        for h in hands:
            sd = json.loads(h["showdown_json"] or "{}")
            winners = json.loads(h["winners_json"] or "[]")
            parts = []
            for r in by_hand.get(h["hand_number"], []):
                seg = f"{r['nick']}:{(r['net'] or 0):+,.0f}({_flags(r)})"
                s = sd.get(r["player_id"])
                if s:
                    mark = {"胜": "胜", "平": "平", "负": "负"}.get(
                        s.get("result"), "")
                    seg += f"[{s.get('cards', '?')}→{s.get('cat', '?')}{mark}]"
                elif r["cards"]:
                    seg += f"[{r['cards']}]"
                parts.append(seg)
            win_str = ", ".join(
                f"{w.get('nick', '?')}(+{w.get('amt', 0):,.0f}"
                f"{(' ' + w['label']) if w.get('label') else ''})"
                for w in winners) or "?"
            out.append(
                f"#{h['hand_number']} {str(h['started_at'] or '')[11:16]} "
                f"底池{h['pot']:,.0f} 牌面[{h['board'] or '-'}] | "
                + " | ".join(parts) + f" ⇒ 赢家: {win_str}")
    else:
        out.append("# 逐手明细")
        out.append("(该局未抓取手牌日志,仅有账本数据;请基于玩家统计做复盘,"
                   "关键牌局一节可改为基于买入/盈亏结构的总体点评)")

    nicks = [s["nick"] for s in stats]
    out.append("")
    out.append("# 硬性要求")
    out.append(f"- 「每人针对性建议」必须为下列全部 {len(nicks)} 位玩家"
               f"各建一个 `### 昵称` 小节,逐一覆盖,不得遗漏:"
               f"{'、'.join(nicks)}")
    return "\n".join(out)


def _pct(v):
    return "-" if v is None else f"{v}%"


def _num(v):
    return "-" if v is None else f"{v:g}"


# --------------------------------------------------------------------------- #
# ai_reviews 表读写
# --------------------------------------------------------------------------- #

def get_status(conn, gid: str) -> dict | None:
    row = conn.execute("SELECT * FROM ai_reviews WHERE gid=?",
                       (gid,)).fetchone()
    if not row:
        return None
    d = dict(row)
    d["advice"] = json.loads(d.pop("advice_json") or "{}")
    return d


def try_mark_running(conn, gid: str,
                     force: bool = False) -> tuple[bool, dict | None]:
    """点击即锁定:仅当该局从未分析(none)或上次失败(failed)时置 running。

    force=True(管理员重新生成):无条件重置为 running 并清空旧内容,
    用于修复截断/结构不全的历史复盘。
    返回 (是否由本次调用启动, 当前状态)。并发点击时只有一次能拿到 True。
    """
    if force:
        conn.execute(
            "INSERT INTO ai_reviews (gid, status, requested_at) "
            "VALUES (?, 'running', ?) "
            "ON CONFLICT(gid) DO UPDATE SET status='running', "
            "requested_at=excluded.requested_at, error=NULL, markdown=NULL, "
            "advice_json=NULL, model=NULL, finished_at=NULL",
            (gid, db.now_str()))
        conn.commit()
        return True, get_status(conn, gid)
    row = conn.execute("SELECT status FROM ai_reviews WHERE gid=?",
                       (gid,)).fetchone()
    now = db.now_str()
    if row is None:
        conn.execute(
            "INSERT INTO ai_reviews (gid, status, requested_at) "
            "VALUES (?, 'running', ?)", (gid, now))
        conn.commit()
        return True, get_status(conn, gid)
    if row["status"] == "failed":
        cur = conn.execute(
            "UPDATE ai_reviews SET status='running', error=NULL, "
            "markdown=NULL, advice_json=NULL, model=NULL, finished_at=NULL "
            "WHERE gid=? AND status='failed'", (gid,))
        conn.commit()
        if cur.rowcount:
            return True, get_status(conn, gid)
    return False, get_status(conn, gid)


def _finish(gid: str, status: str, model: str | None,
            markdown: str | None, advice: dict | None,
            error: str | None, db_path: str | None = None) -> None:
    conn = db.init_db(db_path)
    try:
        conn.execute(
            "UPDATE ai_reviews SET status=?, model=?, markdown=?, "
            "advice_json=?, error=?, finished_at=? WHERE gid=?",
            (status, model, markdown,
             json.dumps(advice or {}, ensure_ascii=False),
             error, db.now_str(), gid))
        conn.commit()
    finally:
        conn.close()


# --------------------------------------------------------------------------- #
# 建议解析
# --------------------------------------------------------------------------- #

def parse_advice(markdown: str) -> dict[str, list[str]]:
    """从「每人针对性建议」章节抽取 {昵称: [建议...]}。"""
    advice: dict[str, list[str]] = {}
    m = re.search(r"^##\s*.*每人针对性建议\s*$", markdown, re.M)
    if not m:
        return advice
    section = markdown[m.end():]
    # 截到下一个二级标题为止
    m2 = re.search(r"^##\s", section, re.M)
    if m2:
        section = section[:m2.start()]
    cur = None
    for line in section.split("\n"):
        h = re.match(r"^###\s+(.+?)\s*$", line)
        if h:
            cur = re.sub(r"[`*]", "", h.group(1)).strip()
            advice.setdefault(cur, [])
            continue
        li = re.match(r"^[-*]\s+(.+?)\s*$", line)
        if li and cur:
            advice[cur].append(li.group(1))
    return {k: v for k, v in advice.items() if v}


# --------------------------------------------------------------------------- #
# Claude 调用
# --------------------------------------------------------------------------- #

MAX_OUTPUT_TOKENS = 16000
# 思考型网关模型(如 qwen3.8-max)可能把输出预算全花在思考上、正文 0 字
# (实测 in=11792 out=16000 chars=0 stop=max_tokens)。此时无正文可续写,
# 唯一出路是提高输出上限整轮重试,按此表逐级升档;网关拒收则自动回退。
TOKEN_ESCALATION = (32000, 64000)
MAX_CONTINUATIONS = 3     # 截断续写最多追加几轮
CONTINUE_HINT = ("上一条输出因达到 max_tokens 被截断。请从截断处直接续写:"
                 "不要重复已输出的内容,不要道歉或解释,保持原有标题层级与 "
                 "Markdown 格式,从中断的那个字继续。")
REPAIR_SYSTEM = ("你是一位职业德州扑克教练。用户会给你一局牌的完整结构化数据"
                 "和一项补写任务。只输出任务要求的章节内容(Markdown),不要代码块"
                 "包裹,不要寒暄;所有结论必须基于给定数据,不得编造。")


def model_name() -> str:
    return (os.environ.get("POKER_AI_MODEL")
            or os.environ.get("ANTHROPIC_MODEL")
            or DEFAULT_MODEL).strip()


def _stream_once(system: str, messages: list, max_tokens: int):
    """单次流式调用,返回 (final_message, 文本)。流式防网关超时。"""
    import anthropic

    client = anthropic.Anthropic(timeout=600.0)
    # Opus 5.5 默认开启 adaptive thinking;省略 thinking 参数即等效,
    # 同时兼容不支持该字段的 Anthropic 兼容网关。
    with client.messages.stream(
            model=model_name(),
            max_tokens=max_tokens,
            system=system,
            messages=messages) as stream:
        msg = stream.get_final_message()
    text = "".join(b.text for b in msg.content if b.type == "text")
    return msg, text


def _is_max_tokens_rejected(exc: Exception) -> bool:
    """网关是否因 max_tokens 超限拒收请求(400)。"""
    s = str(exc).lower()
    return ("max_tokens" in s or "max tokens" in s
            or "maximum" in s) and type(exc).__name__ in (
                "BadRequestError", "APIStatusError", "APIError")


def _call_with_continuations(system: str, messages: list, tag: str
                             ) -> tuple[str, str]:
    """带截断续写 + 输出上限升档的调用,返回 (stop_reason, 拼接全文)。

    - 有正文但 stop_reason=max_tokens:把已输出文本作为 assistant 轮、
      追加续写指令再调,直到正常结束或达到 MAX_CONTINUATIONS
      (思考型模型正文常在章节中途被截断,曾出现 out=16000 而正文仅 764 字);
    - 正文为空且 stop_reason=max_tokens:输出预算被思考全部耗尽,
      无正文可续,按 TOKEN_ESCALATION 提高 max_tokens 整轮重试;
      网关拒收过大的 max_tokens 时回退上一档。
    """
    parts: list[str] = []
    stop = None
    max_tokens = MAX_OUTPUT_TOKENS
    esc_i = 0            # 下一档升档下标
    cont = 0             # 已用续写轮数
    while True:
        try:
            msg, text = _stream_once(system, messages, max_tokens)
        except Exception as exc:  # noqa: BLE001
            if _is_max_tokens_rejected(exc) \
                    and max_tokens > MAX_OUTPUT_TOKENS:
                log.warning("ai_review %s 网关拒收 max_tokens=%d,回退 %d "
                            "且不再升档: %s", tag, max_tokens,
                            MAX_OUTPUT_TOKENS, exc)
                max_tokens = MAX_OUTPUT_TOKENS
                esc_i = len(TOKEN_ESCALATION)   # 网关上限即此,停止升档
                continue
            raise
        stop = getattr(msg, "stop_reason", None)
        usage = getattr(msg, "usage", None)
        log.info("ai_review %s part=%d stop=%s chars=%d max_tokens=%d "
                 "usage in=%s out=%s", tag, cont + 1, stop, len(text),
                 max_tokens,
                 getattr(usage, "input_tokens", "?") if usage else "?",
                 getattr(usage, "output_tokens", "?") if usage else "?")
        if text:
            parts.append(text)
        if stop != "max_tokens":
            break
        if not text:
            # 思考耗尽预算、正文为空:升档重试(不计入续写轮数)
            if esc_i < len(TOKEN_ESCALATION):
                max_tokens = TOKEN_ESCALATION[esc_i]
                esc_i += 1
                log.info("ai_review %s 正文为空(思考耗尽预算),"
                         "升档 max_tokens=%d 重试", tag, max_tokens)
                continue
            log.error("ai_review %s 正文为空且已升到 max_tokens=%d,放弃",
                      tag, max_tokens)
            break
        cont += 1
        if cont > MAX_CONTINUATIONS:
            break
        messages = messages + [
            {"role": "assistant", "content": text},
            {"role": "user", "content": CONTINUE_HINT},
        ]
    return stop, "".join(parts).strip()


def call_claude(context: str) -> tuple[str, str]:
    """返回 (模型名, markdown 全文)。异常向上抛。"""
    if not (os.environ.get("ANTHROPIC_API_KEY")
            or os.environ.get("ANTHROPIC_AUTH_TOKEN")):
        raise RuntimeError(
            "缺少 AI 凭证:请为服务进程设置 ANTHROPIC_API_KEY 或 "
            "ANTHROPIC_AUTH_TOKEN(可选 ANTHROPIC_BASE_URL / POKER_AI_MODEL,"
            "亦可写入 service/ai.env 由 run.sh 加载)")

    model = model_name()
    log.info("ai_review call model=%s context=%dchars", model, len(context))
    stop, full = _call_with_continuations(
        SYSTEM_PROMPT, [{"role": "user", "content": context}], "main")
    if stop == "refusal":
        raise RuntimeError("模型出于安全策略拒绝了本次分析请求(refusal)")
    if not full:
        raise RuntimeError(
            f"模型未返回正文(stop_reason={stop};输出预算疑被思考耗尽,"
            f"已尝试升档 max_tokens 至 {TOKEN_ESCALATION[-1]})")
    return model, full


def _repair_advice(context: str, markdown: str,
                   missing: list[str], nicks: list[str]) -> str:
    """正文缺「每人针对性建议」章(或缺其中部分玩家)时,定向补写并拼回。"""
    has_head = bool(re.search(r"^##\s*.*每人针对性建议\s*$", markdown, re.M))
    if has_head:
        instruction = (
            "# 补写任务\n上文复盘的「每人针对性建议」章节缺少以下玩家:"
            f"{'、'.join(missing)}。\n仅输出这些玩家的 `### 昵称` 小节"
            "(每人 3-6 条 `- ` 建议,引用本局真实数据/手数),"
            "不要输出 ## 标题,不要重复其他玩家或章节。")
    else:
        instruction = (
            "# 补写任务\n上文复盘缺少「## 三、每人针对性建议」章节。\n"
            "仅输出该章节:以 `## 三、每人针对性建议` 标题开头,为下列全部 "
            f"{len(nicks)} 位玩家各建一个 `### 昵称` 小节:{'、'.join(nicks)}\n"
            "每人 3-6 条 `- ` 建议,必须针对该玩家本局的具体数据和具体手牌,"
            "引用真实数字/手数。")
    stop, extra = _call_with_continuations(
        REPAIR_SYSTEM,
        [{"role": "user", "content": context + "\n\n" + instruction}],
        "repair")
    if not extra:
        log.warning("ai_review repair 未产出内容 stop=%s", stop)
        return markdown
    extra = extra.lstrip()
    if has_head:
        # 章节已存在:模型若仍带了标题行,去掉,避免 parse_advice 截错段
        if extra.startswith("#"):
            extra = extra.split("\n", 1)[1].lstrip()
    elif not extra.startswith("##"):
        extra = "## 三、每人针对性建议\n\n" + extra
    return markdown.rstrip() + "\n\n" + extra


def run_review(gid: str, db_path: str | None = None) -> None:
    """后台线程入口:构建上下文 → 调 Claude → 补全建议章 → 结果入库。"""
    model = None
    try:
        conn = db.init_db(db_path)
        try:
            context = build_context(conn, gid)
            nicks = [r["nick"] for r in conn.execute(
                "SELECT nick FROM game_player_stats WHERE gid=? "
                "ORDER BY net_ledger DESC", (gid,)).fetchall()]
        finally:
            conn.close()
        if not context:
            raise RuntimeError(f"对局 {gid} 不在库中")
        model, markdown = call_claude(context)
        advice = parse_advice(markdown)
        missing = [n for n in nicks if n not in advice]
        if missing:
            log.info("ai_review 建议章不全 gid=%s missing=%s", gid, missing)
            markdown = _repair_advice(context, markdown, missing, nicks)
            advice = parse_advice(markdown)
        _finish(gid, "done", model, markdown, advice, None, db_path)
        log.info("ai_review done gid=%s model=%s advice_players=%d md=%dchars",
                 gid, model, len(advice), len(markdown))
    except Exception as exc:  # noqa: BLE001
        log.error("ai_review failed gid=%s: %s", gid, exc)
        try:
            _finish(gid, "failed", model, None, None,
                    f"{exc.__class__.__name__}: {exc}", db_path)
        except Exception:  # noqa: BLE001
            log.exception("ai_review 写回失败状态出错 gid=%s", gid)
