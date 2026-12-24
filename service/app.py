#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PokerNow 分析服务 — 把 pipeline 工作流包装成 HTTP API
=========================================================

启动:
    python3 service/app.py [--port 8787] [--host 0.0.0.0]

鉴权模型(用户系统:管理员 admin / 玩家 player 两级角色):
    - 所有读接口(GET 查询)公开,游客无需登录即可浏览看板;
    - **登录用户(玩家+管理员)**:运行分析/抓取日志/上传 ledger/上传
      Full Log/AI 复盘/修改自己的头像签名(POST /api/profile);
    - **仅管理员**:注册用户、删除用户(/api/users*)、清空当日数据
      (/api/clear_day);
    - 账号:管理员凭证来自环境变量 POKER_ADMIN_USER/PASS 或
      service/admin.json(忘记密码删文件重启重新生成);玩家账号按
      player_career 现有玩家自动预置(用户名=玩家昵称,初始密码
      POKER_DEFAULT_PASS,默认 ygentertainment),新玩家入库后自动补建;
    - 统一认证入口:看板 `/ui/`、牌桌 `/game/` 与回放页未登录均 302 到
      独立登录页 `/login`(静态资源 `/auth/*`,不缓存),一处登录同时进入
      两个系统;`next` 仅允许回跳 /ui/ 或 /game/ 同源路径,防止开放重定向;
    - 登录 POST /api/login,会话存签名 Cookie(7 天,Path=/);
      看板右上角头像下拉菜单:个人信息(用户面板)/ 登出(登出后回 /login)。

接口:
    GET  /api/health                服务与库状态
    POST /api/login                 {"username","password"} 用户登录(管理员/玩家)
    POST /api/logout                退出登录
    GET  /api/me                    当前会话身份 {logged_in, username, role, …}
    GET  /api/users                 用户列表(管理员)★★
    POST /api/users                 注册用户 {"username","role?","password?"}★★
    POST /api/users/delete          删除用户 {"username"}★★
    POST /api/users/set_password    重置/修改玩家密码 {"username","reset"|
                                    "new_password"}★★
    POST /api/clear_day             清空某日数据 {"date","confirm"}★★
    POST /api/profile               改自己签名/上传头像+裁剪(multipart)★
    POST /api/change_password       修改自己的密码(验证旧密码)★
    GET  /api/my_highlights         我的生涯概览/高光Pot/最大牌面★
    GET  /api/highlights/<identity> 任意玩家生涯高光+签名头像(公开,档案弹窗)
    POST /api/analyze               {"target": "<url 或 gid>"} 触发全流程(异步)★
         ?target=...&force=1        也支持 query 参数
    POST /api/upload_ledger         手动上传 ledger CSV(multipart)离线入库★
    POST /api/upload_logs           手动上传 Full Log(CSV/JSON,multipart),
                                    抓不到详细日志时的兜底通道★
    GET  /api/jobs/<gid>            任务状态(running/done/failed + 阶段)
    GET  /api/games                 全部对局列表
    GET  /api/game/<gid>            单局:元信息 + 每人统计/形象/建议 + 最大底池 + All-in
    GET  /api/game/<gid>/series     单局每人逐手累计盈亏(折线数据)
    GET  /api/game/<gid>/review     单局复盘 Markdown 原文
    POST /api/ai_review             {"target": "<url 或 gid>"} 触发 Claude AI 复盘★
                                    (每局仅一次:点击即锁定,重复请求返回 409)
    GET  /api/ai_review/<gid>       AI 复盘状态/结果(none|running|done|failed)
    GET  /api/players               全体玩家生涯概览(形象 + 建议)
    GET  /api/rank                  PNPP 水平分排行(非零和累计,仅日志手)
    GET  /api/rank/<identity>       Rank 详情:分数分解/能力多边形/权重
    GET  /api/player/<identity>     单玩家长期档案(含演进)
    GET  /api/trend/all             全员跨场次累计盈亏(折线数据)

    ★ = 需登录(玩家/管理员);★★ = 需管理员。
    未登录/权限不足返回 401 {"need_admin": true, "need_login": true}

供 Chrome 插件(view 页)直接消费;CORS 全开(*),仅建议在内网/本机部署。
"""
from __future__ import annotations

import argparse
import csv
import glob
import gzip
import hashlib
import hmac
import io
import itertools
import json
import logging
import os
import queue
import re
import secrets
import shutil
import sqlite3
import sys
import threading
import time
import traceback
from datetime import datetime
from urllib.parse import quote, urlsplit
from logging.handlers import RotatingFileHandler

from itsdangerous import BadSignature, SignatureExpired, \
    URLSafeTimedSerializer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from flask import Flask, Response, abort, jsonify, redirect, request, send_file, \
    send_from_directory  # noqa: E402

import pokernow_stats as ps  # noqa: E402
import run_pipeline as rp  # noqa: E402
from pipeline import ai_review, db, fetcher, ingest, profiles, rank, \
    report  # noqa: E402

app = Flask(__name__)

DB_PATH = os.environ.get("POKER_DB", db.DEFAULT_DB)
REPORTS_ROOT = os.environ.get("POKER_REPORTS", os.path.join(ROOT, "reports"))

# --- 日志:项目目录 logs/service.log,滚动 5MB × 3 ---
LOG_DIR = os.path.join(ROOT, "logs")
os.makedirs(LOG_DIR, exist_ok=True)
_file_handler = RotatingFileHandler(os.path.join(LOG_DIR, "service.log"),
                                    maxBytes=5 * 1024 * 1024, backupCount=3,
                                    encoding="utf-8")
_file_handler.setFormatter(logging.Formatter(
    "%(asctime)s %(levelname)s [%(name)s] %(message)s"))
log = logging.getLogger("pokersvc")
log.setLevel(logging.INFO)
log.addHandler(_file_handler)
log.addHandler(logging.StreamHandler(sys.stdout))
app.logger.addHandler(_file_handler)
logging.getLogger("werkzeug").addHandler(_file_handler)
logging.getLogger("werkzeug").setLevel(logging.INFO)

JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()


# --------------------------------------------------------------------------- #
# 管理员登录(会话 Cookie 鉴权;token 机制已移除)
# --------------------------------------------------------------------------- #

SERVICE_DIR = os.path.join(ROOT, "service")
ADMIN_FILE = os.environ.get("POKER_ADMIN_FILE",
                            os.path.join(SERVICE_DIR, "admin.json"))
SECRET_FILE = os.path.join(SERVICE_DIR, ".secret")
SESSION_COOKIE = "pn_admin"
SESSION_MAX_AGE = 7 * 24 * 3600          # 会话有效期 7 天


def _write_private(path: str, content: str):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(content)


def _load_secret() -> bytes:
    """会话签名密钥:环境变量 > service/.secret(首次自动生成)。"""
    env = os.environ.get("POKER_SESSION_SECRET", "").strip()
    if env:
        return env.encode()
    try:
        with open(SECRET_FILE, encoding="utf-8") as f:
            sec = f.read().strip()
        if sec:
            return sec.encode()
    except OSError:
        pass
    sec = secrets.token_hex(32)
    try:
        _write_private(SECRET_FILE, sec)
    except OSError as exc:
        log.error("无法写入 %s(%s),重启后会话将失效", SECRET_FILE, exc)
    return sec.encode()


_serializer = URLSafeTimedSerializer(_load_secret(), salt="pn-admin")


def _hash_pwd(pwd: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{pwd}".encode()).hexdigest()


def _load_admin() -> dict:
    """管理员凭证:环境变量 POKER_ADMIN_USER/PASS 优先;其次 service/admin.json;
    都没有则自动生成随机密码写入文件(明文只出现在日志里一次)。"""
    user = os.environ.get("POKER_ADMIN_USER", "").strip()
    pwd = os.environ.get("POKER_ADMIN_PASS", "")
    if user and pwd:
        return {"username": user, "salt": "env",
                "pass_sha256": _hash_pwd(pwd, "env"), "source": "env"}
    try:
        with open(ADMIN_FILE, encoding="utf-8") as f:
            d = json.load(f)
        if d.get("username") and d.get("pass_sha256"):
            d["source"] = ADMIN_FILE
            return d
    except (OSError, json.JSONDecodeError):
        pass
    user = user or "admin"
    pwd = secrets.token_urlsafe(9)
    salt = secrets.token_hex(8)
    d = {"username": user, "salt": salt, "pass_sha256": _hash_pwd(pwd, salt)}
    try:
        _write_private(ADMIN_FILE, json.dumps(d, ensure_ascii=False, indent=2))
        log.warning("已生成管理员凭证 → 用户名: %s  密码: %s  (文件 %s 只存哈希,"
                    "请妥善保存本行;忘记可删文件重启重新生成)",
                    user, pwd, ADMIN_FILE)
    except OSError as exc:
        log.error("无法写入 %s(%s),本次用临时凭证 → 用户名: %s  密码: %s",
                  ADMIN_FILE, exc, user, pwd)
    d["source"] = ADMIN_FILE
    return d


ADMIN = _load_admin()

DEFAULT_USER_PASS = os.environ.get("POKER_DEFAULT_PASS", "ygentertainment")

_USERS_LOCK = threading.Lock()
_USERS_BOOTSTRAPPED = False


def _new_user(conn, username: str, password: str, role: str = "player",
              identity: str = "") -> bool:
    salt = secrets.token_hex(8)
    try:
        conn.execute(
            "INSERT INTO users (username, role, salt, pass_hash, identity, "
            "signature, avatar, created_at) VALUES (?,?,?,?,?,'','',?)",
            (username, role, salt, _hash_pwd(password, salt), identity,
             db.now_str()))
        return True
    except sqlite3.IntegrityError:      # 并发/重复:用户名已存在
        return False


def _seed_users(conn) -> int:
    """管理员凭证入表 + 按现有玩家自动建预置账号(只补缺,不覆盖已有)。"""
    row = conn.execute("SELECT id FROM users WHERE username=?",
                       (ADMIN["username"],)).fetchone()
    if row is None:
        conn.execute(
            "INSERT OR IGNORE INTO users (username, role, salt, pass_hash, "
            "identity, signature, avatar, created_at) "
            "VALUES (?,?,?,?,'','','',?)",
            (ADMIN["username"], "admin", ADMIN["salt"],
             ADMIN["pass_sha256"], db.now_str()))
    elif ADMIN["source"] == "env":      # 环境变量凭证始终为准
        conn.execute("UPDATE users SET salt=?, pass_hash=?, role='admin' "
                     "WHERE username=?",
                     (ADMIN["salt"], ADMIN["pass_sha256"], ADMIN["username"]))
    n = 0
    for r in conn.execute("SELECT identity, nick FROM player_career"):
        nick = (r["nick"] or "").strip()
        if not nick:
            continue
        if conn.execute("SELECT 1 FROM users WHERE username=? OR identity=?",
                        (nick, r["identity"])).fetchone():
            continue
        if _new_user(conn, nick, DEFAULT_USER_PASS, "player", r["identity"]):
            n += 1
    conn.commit()
    return n


def _ensure_users(conn) -> None:
    global _USERS_BOOTSTRAPPED
    if _USERS_BOOTSTRAPPED:
        return
    with _USERS_LOCK:
        if _USERS_BOOTSTRAPPED:
            return
        n = _seed_users(conn)
        _USERS_BOOTSTRAPPED = True
        if n:
            log.info("用户系统:已按现有玩家预置 %d 个账号(初始密码为预置值)",
                     n)


def _session_user(req) -> dict | None:
    """从会话 Cookie 解析当前用户,返回 users 表行(dict)或 None。"""
    tok = req.cookies.get(SESSION_COOKIE)
    if not tok:
        return None
    try:
        data = _serializer.loads(tok, max_age=SESSION_MAX_AGE)
    except (BadSignature, SignatureExpired):
        return None
    u = data.get("u") if isinstance(data, dict) else None
    if not u:
        return None
    conn = _conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE username=?",
                           (u,)).fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def _is_admin(req) -> bool:
    u = _session_user(req)
    return bool(u and u["role"] == "admin")


# 权限分级(读接口全部公开,游客可浏览):
#   USER  = 登录即可(玩家+管理员):上传数据/触发分析/AI复盘/改自己资料
#   ADMIN = 仅管理员:用户管理、清空当日数据
USER_REQUIRED = {
    ("POST", "/api/analyze"), ("GET", "/api/analyze"),
    ("POST", "/api/fetch_logs"), ("GET", "/api/fetch_logs"),
    ("POST", "/api/upload"),
    ("POST", "/api/upload_ledger"),
    ("POST", "/api/upload_logs"),
    ("POST", "/api/ai_review"),
    ("POST", "/api/profile"),
    ("POST", "/api/change_password"),
    ("GET", "/api/my_highlights"),
}
ADMIN_REQUIRED = {
    ("GET", "/api/users"),
    ("POST", "/api/users"),
    ("POST", "/api/users/delete"),
    ("POST", "/api/users/set_password"),
    ("POST", "/api/clear_day"),
}


# --------------------------------------------------------------------------- #
# CORS + 鉴权
# --------------------------------------------------------------------------- #

@app.after_request
def _cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return resp


@app.before_request
def _auth():
    """读接口公开;USER_REQUIRED 需登录(玩家/管理员);ADMIN_REQUIRED 需管理员。

    401 响应保留 need_admin 字段,兼容看板既有的「弹登录框后重试」逻辑。
    """
    if request.method == "OPTIONS":
        return None
    key = (request.method, request.path)
    if key in ADMIN_REQUIRED:
        if not _is_admin(request):
            log.warning("admin required: %s %s from %s", request.method,
                        request.path, request.remote_addr)
            return jsonify({"error": "需要管理员登录", "need_admin": True,
                            "need_login": True}), 401
    elif key in USER_REQUIRED:
        if not _session_user(request):
            log.warning("login required: %s %s from %s", request.method,
                        request.path, request.remote_addr)
            return jsonify({"error": "需要登录(玩家或管理员)",
                            "need_admin": True, "need_login": True}), 401
    return None


@app.route("/api/login", methods=["POST", "OPTIONS"])
def login():
    if request.method == "OPTIONS":
        return "", 204
    ip = request.remote_addr or "?"
    data = request.get_json(silent=True) or {}
    user = (data.get("username") or "").strip()
    pwd = data.get("password") or ""
    role = ""
    ok = False
    conn = _conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE username=?",
                           (user,)).fetchone()
        if row and row["salt"] and row["pass_hash"] and hmac.compare_digest(
                _hash_pwd(pwd, row["salt"]), row["pass_hash"]):
            ok = True
            role = row["role"]
            conn.execute("UPDATE users SET last_login=? WHERE id=?",
                         (db.now_str(), row["id"]))
            conn.commit()
    finally:
        conn.close()
    if not ok:
        log.warning("login failed user=%r from %s", user, ip)
        return jsonify({"error": "用户名或密码错误"}), 401
    resp = jsonify({"ok": True, "username": user, "role": role})
    resp.set_cookie(SESSION_COOKIE, _serializer.dumps({"u": user}),
                    max_age=SESSION_MAX_AGE, httponly=True, path="/",
                    samesite="Lax", secure=request.is_secure)
    log.info("login ok user=%s role=%s from %s", user, role, ip)
    return resp


@app.route("/api/logout", methods=["POST", "OPTIONS"])
def logout():
    if request.method == "OPTIONS":
        return "", 204
    resp = jsonify({"ok": True})
    resp.delete_cookie(SESSION_COOKIE, path="/")
    return resp


def _avatar_url(u: dict) -> str:
    return ("/ui/avatars/" + u["avatar"]) if u.get("avatar") else ""


@app.route("/api/me")
def me():
    u = _session_user(request)
    if not u:
        return jsonify({"admin": False, "logged_in": False,
                        "username": "", "role": ""})
    return jsonify({"admin": u["role"] == "admin", "logged_in": True,
                    "username": u["username"], "role": u["role"],
                    "identity": u["identity"] or "",
                    "signature": u["signature"] or "",
                    "avatar_url": _avatar_url(u),
                    "avatar_crop": u["avatar_crop"] or ""})


def _conn():
    conn = db.init_db(DB_PATH)
    _ensure_users(conn)     # 首次连接时引导用户表(管理员入表+玩家预置账号)
    return conn


# --------------------------------------------------------------------------- #
# 分析任务(后台线程)
# --------------------------------------------------------------------------- #

def _set_job(gid: str, **kw):
    with JOBS_LOCK:
        JOBS.setdefault(gid, {}).update(kw)


def _run_job(gid: str, force: bool, delay: float, mode: str = "full"):
    """mode: full=全流程; logs=强制重抓每手详细日志再入库。"""
    date_str = db.now_str()[:10]
    report_root = os.path.join(REPORTS_ROOT, date_str)
    os.makedirs(report_root, exist_ok=True)
    conn = None
    log.info("job start gid=%s mode=%s force=%s", gid, mode, force)
    try:
        _set_job(gid, state="running", stage="init", error=None, note=None,
                 started=db.now_str())
        conn = _conn()
        _set_job(gid, stage={"logs": "抓取每手详细日志",
                             "upload": "推送数据入库"}.get(mode,
                                                          "fetch+parse+ingest"))
        summary = rp.process_game(conn, gid, report_root,
                                  use_network=(mode != "upload"),
                                  force=force,
                                  force_logs=(mode == "logs"), delay=delay)
        _set_job(gid, stage="career+day+reports")
        ingest.rebuild_all_careers(conn)
        _seed_users(conn)     # 新出现的玩家自动补建预置账号
        ingest.rebuild_day_stats(conn)
        rank.rebuild_all(conn)          # PNPP 分数全量重算(仅日志手)
        db.sync_legacy_player_records(conn)
        rp.build_reports(conn, report_root, date_str, [gid])
        note = None
        if summary.get("skipped_fetch"):
            note = "数据已完备(日志在库),未重复抓取,直接分析完成"
        elif not summary.get("has_hand_logs"):
            note = ("推送数据不含手牌日志(本次仅入库账本)" if mode == "upload"
                    else "未抓取到每手详细日志(网络不可达或该局无日志),"
                         "HUD/当日数据暂缺;网络恢复后点「抓取详细日志」重试,"
                         "或用「上传 Full Log」手动上传日志文件兜底")
        _set_job(gid, state="done", stage="done", note=note,
                 finished=db.now_str())
        log.info("job done gid=%s mode=%s hands=%s note=%s", gid, mode,
                 summary.get("total_hands"), note)
    except Exception as exc:  # noqa: BLE001
        log.error("job failed gid=%s mode=%s: %s", gid, mode, exc)
        _set_job(gid, state="failed", stage="error",
                 error=f"{exc.__class__.__name__}: {exc}",
                 detail=traceback.format_exc(limit=3),
                 finished=db.now_str())
    finally:
        if conn:
            conn.close()


def _enqueue_job(gid: str, force: bool, delay: float, mode: str) -> dict:
    with JOBS_LOCK:
        cur = JOBS.get(gid)
        if cur and cur.get("state") == "running":
            return {"gid": gid, "state": "running",
                    "stage": cur.get("stage"), "note": "任务进行中"}
    _set_job(gid, state="running", stage="queued", mode=mode)
    t = threading.Thread(target=_run_job, args=(gid, force, delay, mode),
                         daemon=True, name=f"job-{gid}-{mode}")
    t.start()
    return {"gid": gid, "state": "running", "stage": "queued", "mode": mode}


def _start_job(gid: str, force: bool, delay: float, mode: str):
    return jsonify(_enqueue_job(gid, force, delay, mode))


# --------------------------------------------------------------------------- #
# 自动重试调度:站点可达后,自动为缺日志的对局补抓每手日志
# --------------------------------------------------------------------------- #

RETRY_MINUTES = int(os.environ.get("POKER_RETRY_MIN", "10"))


def _site_reachable() -> bool:
    try:
        fetcher._get(f"{ps.BASE}/", tries=1, timeout=6)
        return True
    except Exception:  # noqa: BLE001
        return False


def _retry_pending_logs():
    conn = _conn()
    gids = [r[0] for r in conn.execute(
        "SELECT gid FROM games WHERE has_hand_logs=0 "
        "ORDER BY game_date DESC LIMIT 20").fetchall()]
    conn.close()
    started = 0
    for gid in gids:
        with JOBS_LOCK:
            busy = any(j.get("state") == "running" for j in JOBS.values())
        if busy:
            break
        res = _enqueue_job(gid, False, 0.25, "logs")
        if res.get("stage") == "queued":
            started += 1
        time.sleep(1)
    return started


def _retry_loop():
    while True:
        time.sleep(max(1, RETRY_MINUTES) * 60)
        try:
            if not _site_reachable():
                log.info("auto-retry: 目标站不可达,跳过本轮")
                continue
            n = _retry_pending_logs()
            if n:
                log.info("auto-retry: 站点可达,已为 %d 个缺日志对局排队补抓", n)
        except Exception:  # noqa: BLE001
            log.exception("auto-retry 轮询异常")


@app.route("/api/analyze", methods=["POST", "GET", "OPTIONS"])
def analyze():
    if request.method == "OPTIONS":
        return "", 204
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        target = data.get("target") or data.get("url") or data.get("gid")
        force = bool(data.get("force"))
        delay = float(data.get("delay") or 0.25)
    else:
        target = request.args.get("target")
        force = bool(request.args.get("force"))
        delay = float(request.args.get("delay") or 0.25)
    if not target:
        return jsonify({"error": "缺少 target(url 或 gid)"}), 400
    try:
        gid = ps.parse_game_id(target)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    return _start_job(gid, force, delay, "full")


@app.route("/api/fetch_logs", methods=["POST", "GET", "OPTIONS"])
def fetch_logs():
    """强制重抓该局每手详细日志并重新入库(计算当日/长期 HUD)。"""
    if request.method == "OPTIONS":
        return "", 204
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        target = data.get("target") or data.get("url") or data.get("gid")
        force = bool(data.get("force"))
        delay = float(data.get("delay") or 0.25)
    else:
        target = request.args.get("target")
        force = bool(request.args.get("force"))
        delay = float(request.args.get("delay") or 0.25)
    if not target:
        return jsonify({"error": "缺少 target(url 或 gid)"}), 400
    try:
        gid = ps.parse_game_id(target)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    # 已完备默认不重抓(直接分析);force=true 才强制重抓
    return _start_job(gid, force, delay, "logs")


@app.route("/api/upload", methods=["POST", "OPTIONS"])
def upload():
    """本机无国际出口时的推送通道:在有网机器抓取后 POST 上来。

    body: {"gid": ..., "ledger_csv": "<原始CSV文本>", "logs": {"1": [entries]}}
    logs 可缺省(仅账本)。写入缓存后以离线模式入库+出报告。
    """
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    gid = (data.get("gid") or "").strip()
    ledger_csv = data.get("ledger_csv") or ""
    logs = data.get("logs") if isinstance(data.get("logs"), dict) else None
    if not gid or not ps_parse_ok(gid):
        return jsonify({"error": "gid 无效"}), 400
    if not ledger_csv and logs is None:
        return jsonify({"error": "ledger_csv 与 logs 至少提供一个"}), 400
    d = os.path.join(ROOT, "data", "raw", gid)
    os.makedirs(d, exist_ok=True)
    if not ledger_csv and not os.path.exists(os.path.join(d, "ledger.csv")) \
            and not fetcher.local_ledger_path(gid):
        return jsonify({"error": "服务端没有该局 ledger:请用「运行分析」"
                                 "(连 ledger 一起推送)"}), 400
    if ledger_csv:
        with open(os.path.join(d, "ledger.csv"), "w",
                  encoding="utf-8-sig", newline="") as f:
            f.write(ledger_csv)
    if logs and len(logs) > 0:   # 空 logs 不覆盖已有手牌缓存
        with open(os.path.join(d, "logs_cache.json"), "w",
                  encoding="utf-8") as f:
            json.dump(logs, f, ensure_ascii=False)
    log.info("upload received gid=%s ledger=%sB logs=%s手", gid,
             len(ledger_csv), len(logs) if logs else 0)
    return jsonify(_enqueue_job(gid, False, 0.25, "upload"))


def ps_parse_ok(gid: str) -> bool:
    try:
        ps.parse_game_id(gid)
        return gid == ps.parse_game_id(gid)
    except ValueError:
        return False


MAX_LEDGER_BYTES = 12 * 1024 * 1024


@app.route("/api/upload_ledger", methods=["POST", "OPTIONS"])
def upload_ledger():
    """管理员手动上传 ledger CSV:存入 ledger/ledger_<gid>.csv 后离线入库。

    multipart/form-data:file=CSV 文件;gid 可选(留空时从文件名
    ledger_<gid>.csv 识别)。保存后以离线模式(mode=upload)排队分析,
    无需国际出口;该局若已有手牌日志则保留,仅账本重入库。
    """
    if request.method == "OPTIONS":
        return "", 204
    f = request.files.get("file")
    if f is None or not f.filename:
        return jsonify({"error": "未选择文件(form 字段名 file)"}), 400
    raw = f.read(MAX_LEDGER_BYTES + 1)
    if len(raw) > MAX_LEDGER_BYTES:
        return jsonify({"error": "文件过大(>12MB)"}), 400
    text = None
    for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        return jsonify({"error": "无法识别编码(需 UTF-8/GBK 的文本 CSV)"}), 400
    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows or "player_id" not in (rows[0] or {}):
        return jsonify({"error": "CSV 表头缺少 player_id 列,"
                                 "不是有效的 PokerNow ledger"}), 400
    gid = (request.form.get("gid") or "").strip()
    if not gid:
        m = re.match(r"ledger_(.+)\.csv$", os.path.basename(f.filename), re.I)
        gid = m.group(1) if m else ""
    if not gid or not ps_parse_ok(gid):
        return jsonify({"error": "无法确定对局 gid:请填写 gid 字段,"
                                 "或将文件命名为 ledger_<gid>.csv"}), 400
    os.makedirs(fetcher.LEDGER_DIR, exist_ok=True)
    dest = os.path.join(fetcher.LEDGER_DIR, f"ledger_{gid}.csv")
    overwrote = os.path.exists(dest)
    with open(dest, "w", encoding="utf-8-sig", newline="") as out:
        out.write(text)
    log.info("upload_ledger gid=%s file=%s %dB rows=%d overwrite=%s from %s",
             gid, f.filename, len(raw), len(rows), overwrote,
             request.remote_addr)
    job = _enqueue_job(gid, False, 0.25, "upload")
    return jsonify({"gid": gid, "path": f"ledger/ledger_{gid}.csv",
                    "bytes": len(raw), "rows": len(rows),
                    "overwrote": overwrote, "job": job})


MAX_LOG_BYTES = 64 * 1024 * 1024

RE_START_HAND = re.compile(r"--\s*starting hand\s*#(\d+)")
# PokerNow「Full Log」CSV 导出:表头 entry,at,order;整局按时间倒序排列,
# order 与 log_v3 的 createdAt 同刻度(epoch 十分之一微秒)
RE_FULLLOG_CSV_HEADER = re.compile(r"^\s*entry\s*,\s*at\s*,\s*order\s*,?\s*$",
                                   re.I)


def _parse_fulllog_csv(text: str) -> list[dict]:
    """Full Log CSV → 平铺条目列表 [{"createdAt","msg"}, ...]。"""
    out = []
    for r in csv.DictReader(io.StringIO(text)):
        msg = (r.get("entry") or "").strip()
        if not msg:
            continue
        ts = 0
        o = (r.get("order") or "").strip()
        if o.lstrip("-").isdigit():
            ts = int(o)
        else:
            at = (r.get("at") or "").strip()
            try:   # ISO 时间 → 与 order 同刻度(epoch 秒 × 1e5)
                ts = int(datetime.fromisoformat(
                    at.replace("Z", "+00:00")).timestamp() * 100000)
            except ValueError:
                ts = 0
        out.append({"createdAt": ts, "msg": msg})
    return out


def _norm_entry(e):
    """归一化单条日志为 {"createdAt": int, "msg": str};无效返回 None。"""
    if not isinstance(e, dict):
        return None
    msg = e.get("msg")
    if not isinstance(msg, str) or not msg:
        msg = e.get("message")
    if not isinstance(msg, str) or not msg:
        return None
    t = e.get("createdAt")
    if t is None:
        t = e.get("created_at")
    out_t = 0
    if isinstance(t, (int, float)):
        out_t = int(t)
    elif isinstance(t, str) and t.strip():
        s = t.strip()
        try:
            out_t = int(s)
        except ValueError:
            try:   # ISO 时间串 → epoch 微秒(仅影响展示口径,排序不受影响)
                out_t = int(datetime.fromisoformat(
                    s.replace("Z", "+00:00")).timestamp() * 1_000_000)
            except ValueError:
                out_t = 0
    return {"createdAt": out_t, "msg": msg}


def _normalize_full_logs(data) -> dict[str, list[dict]]:
    """把 PokerNow Full Log 的各种变体归一为 {手号(str): [entries]}。

    兼容:
      - dict {手号: [entries]}(logs_cache / push_logs / 插件推送格式),
        以及 {"logs"/"hands"/"entries"/"data": ...} 包装层;
      - list 平铺条目数组(整局日志下载):带 handNumber 字段按其分组,
        否则按 "-- starting hand #N" 消息切分手。
    """
    if isinstance(data, dict):
        for key in ("logs", "hands", "entries", "data"):
            if isinstance(data.get(key), (dict, list)):
                data = data[key]
                break
    out: dict[str, list] = {}
    if isinstance(data, dict):
        for k, v in data.items():
            if not isinstance(v, list):
                continue
            try:
                n = int(str(k).strip())
            except ValueError:
                continue
            ents = [ne for ne in (_norm_entry(e) for e in v) if ne]
            if ents:
                out[str(n)] = ents
    elif isinstance(data, list):
        # Full Log CSV 导出为整局倒序:先按时间升序还原,再按标记分手
        def _ts(e):
            if isinstance(e, dict):
                try:
                    return int(e.get("createdAt") or 0)
                except (TypeError, ValueError):
                    return 0
            return 0
        data = sorted(data, key=_ts)
        cur = None
        for raw in data:
            e = _norm_entry(raw)
            if e is None:
                continue
            hn = None
            if isinstance(raw, dict):
                hn = raw.get("handNumber")
                if hn is None:
                    hn = raw.get("hand_number")
            if hn is not None:
                try:
                    cur = str(int(hn))
                except (TypeError, ValueError):
                    pass
            else:
                m = RE_START_HAND.search(e["msg"])
                if m:
                    cur = m.group(1)
            if cur is not None:
                out.setdefault(cur, []).append(e)
    for ents in out.values():
        ents.sort(key=lambda x: x["createdAt"])
    return out


@app.route("/api/upload_logs", methods=["POST", "OPTIONS"])
def upload_logs():
    """管理员手动上传 PokerNow Full Log(CSV 或 JSON):服务端抓不到详细
    日志(无国际出口)且浏览器代抓不可用时的兜底通道。

    支持格式:PokerNow 导出的 Full Log CSV(entry,at,order,整局倒序)、
    平铺 JSON 数组(带 handNumber 或靠 starting hand 消息分手)、
    {手号:[条目]} 字典(push_logs/插件同款)、NDJSON。
    multipart/form-data:file=日志文件;gid 可选(留空从文件名识别)。
    归一化后写入 data/raw/<gid>/logs_cache.json(与已有缓存按手合并,
    上传的同手优先),随后排队离线解析入库(需该局已有 ledger)。
    """
    if request.method == "OPTIONS":
        return "", 204
    f = request.files.get("file")
    if f is None or not f.filename:
        return jsonify({"error": "未选择文件(form 字段名 file)"}), 400
    raw = f.read(MAX_LOG_BYTES + 1)
    if len(raw) > MAX_LOG_BYTES:
        return jsonify({"error": "文件过大(>64MB)"}), 400
    text = None
    for enc in ("utf-8-sig", "utf-8", "gbk", "gb18030"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        return jsonify({"error": "无法识别编码(需 CSV/JSON 文本文件)"}), 400
    head = text.split("\n", 1)[0] or ""
    if RE_FULLLOG_CSV_HEADER.match(head):
        data = _parse_fulllog_csv(text)       # PokerNow Full Log CSV 导出
    elif "player_id" in head:
        return jsonify({"error": "该文件是 ledger CSV:"
                                 "请用「上传 ledger」上传账本"}), 400
    else:
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            lines = []  # NDJSON 兜底:每行一条 JSON(容忍首尾括号/尾逗号)
            for ln in text.splitlines():
                ln = ln.strip().rstrip(",")
                if not ln or ln in ("[", "]"):
                    continue
                try:
                    lines.append(json.loads(ln))
                except json.JSONDecodeError:
                    return jsonify({"error": "文件不是有效 JSON"
                                             "(也非逐行 JSON/Full Log CSV)"}), 400
            data = lines
    logs = _normalize_full_logs(data)
    if not logs:
        return jsonify({"error": "未从文件解析出任何手牌日志:需要 Full Log "
                                 "CSV(entry,at,order)或含 msg/createdAt 的 "
                                 "JSON(平铺数组还需 handNumber 或"
                                 "「-- starting hand #N」消息分手)"}), 400
    gid = (request.form.get("gid") or "").strip()
    if not gid:
        m = re.search(r"(pgl[A-Za-z0-9_\-]{6,})",
                      os.path.basename(f.filename))
        gid = m.group(1) if m else ""
    if not gid or not ps_parse_ok(gid):
        return jsonify({"error": "无法确定对局 gid:请填写 gid 字段,"
                                 "或让文件名包含对局链接/gid"}), 400
    d = os.path.join(ROOT, "data", "raw", gid)
    if not os.path.exists(os.path.join(d, "ledger.csv")) \
            and not fetcher.local_ledger_path(gid):
        return jsonify({"error": f"对局 {gid} 尚无 ledger:"
                                 "请先用「上传 ledger」上传账本 CSV"}), 400
    os.makedirs(d, exist_ok=True)
    cache = os.path.join(d, "logs_cache.json")
    old_hands = 0
    if os.path.exists(cache):
        try:
            with open(cache, encoding="utf-8") as fp:
                old = json.load(fp)
            if isinstance(old, dict):
                old_hands = len(old)
                for k, v in old.items():   # 已有手保留,上传的同手覆盖
                    logs.setdefault(k, v)
        except (json.JSONDecodeError, OSError):
            pass
    with open(cache, "w", encoding="utf-8") as fp:
        json.dump(logs, fp, ensure_ascii=False)
    n_entries = sum(len(v) for v in logs.values())
    log.info("upload_logs gid=%s file=%s %dB hands=%d entries=%d "
             "old_hands=%d from %s", gid, f.filename, len(raw), len(logs),
             n_entries, old_hands, request.remote_addr)
    job = _enqueue_job(gid, False, 0.25, "upload")
    return jsonify({"gid": gid, "hands": len(logs), "entries": n_entries,
                    "old_hands": old_hands,
                    "path": f"data/raw/{gid}/logs_cache.json", "job": job})


# --------------------------------------------------------------------------- #
# 用户系统:用户管理(管理员)/ 个人资料(登录用户)/ 生涯高光 / 清空当日数据
# --------------------------------------------------------------------------- #

AVATAR_DIR = os.path.join(ROOT, "webui", "avatars")
AVATAR_EXTS = {".png": b"\x89PNG", ".jpg": b"\xff\xd8", ".jpeg": b"\xff\xd8",
               ".gif": b"GIF8", ".webp": b"RIFF"}
MAX_AVATAR_BYTES = 2 * 1024 * 1024
RE_USERNAME = re.compile(r"^[A-Za-z0-9_\-一-鿿][A-Za-z0-9_\-一-鿿 ]{1,31}$")
CAT_ORDER = {c: i for i, c in enumerate(
    ["高牌", "一对", "两对", "三条", "顺子", "同花", "葫芦", "四条", "同花顺"])}


def _user_out(r: dict) -> dict:
    return {"id": r["id"], "username": r["username"], "role": r["role"],
            "identity": r["identity"] or "", "signature": r["signature"] or "",
            "avatar_url": _avatar_url(r),
            "avatar_crop": r["avatar_crop"] or "",
            "created_at": r["created_at"] or "",
            "last_login": r["last_login"] or ""}


def _valid_crop(s: str) -> bool:
    """裁剪参数 {zoom,dx,dy} 合法性:zoom 0.5~8,dx/dy -300~300(%)。"""
    try:
        c = json.loads(s)
        z, dx, dy = float(c["zoom"]), float(c["dx"]), float(c["dy"])
        return 0.5 <= z <= 8 and -300 <= dx <= 300 and -300 <= dy <= 300
    except (ValueError, TypeError, KeyError, json.JSONDecodeError):
        return False


@app.route("/api/users", methods=["GET"])
def users_list():
    conn = _conn()
    rows = conn.execute("SELECT * FROM users ORDER BY "
                        "CASE role WHEN 'admin' THEN 0 ELSE 1 END, "
                        "username").fetchall()
    conn.close()
    return jsonify([_user_out(dict(r)) for r in rows])


@app.route("/api/users", methods=["POST", "OPTIONS"])
def users_create():
    """管理员注册用户:username 必填;password 缺省用预置密码;role 默认玩家。

    用户名与现有玩家昵称同名时自动关联该玩家身份(面板高光数据即其生涯)。
    """
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    role = (data.get("role") or "player").strip()
    pwd = data.get("password") or DEFAULT_USER_PASS
    if not RE_USERNAME.match(username):
        return jsonify({"error": "用户名无效:2-32 位中英文/数字/下划线/连字符"}), 400
    if role not in ("admin", "player"):
        return jsonify({"error": "role 只能是 admin 或 player"}), 400
    if len(str(pwd)) < 6:
        return jsonify({"error": "密码至少 6 位"}), 400
    ident = db.identity_of(username)
    conn = _conn()
    try:
        if conn.execute("SELECT 1 FROM users WHERE username=?",
                        (username,)).fetchone():
            return jsonify({"error": f"用户名 {username} 已存在"}), 409
        if not conn.execute("SELECT 1 FROM player_career WHERE identity=?",
                            (ident,)).fetchone():
            ident = ""       # 无对应玩家:先不关联,面板显示生涯空缺
        _new_user(conn, username, str(pwd), role, ident)
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE username=?",
                           (username,)).fetchone()
        log.info("user created: %s role=%s by=%s", username, role,
                 (_session_user(request) or {}).get("username", "?"))
        return jsonify(_user_out(dict(row)))
    finally:
        conn.close()


@app.route("/api/users/delete", methods=["POST", "OPTIONS"])
def users_delete():
    """管理员删除用户。不能删自己;不能删掉最后一个管理员。"""
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    me = _session_user(request)
    conn = _conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE username=?",
                           (username,)).fetchone()
        if not row:
            return jsonify({"error": "用户不存在"}), 404
        if me and row["username"] == me["username"]:
            return jsonify({"error": "不能删除当前登录的自己"}), 400
        if row["role"] == "admin":
            n = conn.execute("SELECT COUNT(*) AS n FROM users "
                             "WHERE role='admin'").fetchone()["n"]
            if n <= 1:
                return jsonify({"error": "不能删除唯一的管理员"}), 400
        conn.execute("DELETE FROM users WHERE id=?", (row["id"],))
        conn.commit()
        if row["avatar"]:
            try:
                os.remove(os.path.join(AVATAR_DIR,
                                       os.path.basename(row["avatar"])))
            except OSError:
                pass
        log.info("user deleted: %s by=%s", username,
                 me["username"] if me else "?")
        return jsonify({"ok": True, "username": username})
    finally:
        conn.close()


@app.route("/api/change_password", methods=["POST", "OPTIONS"])
def change_password():
    """登录用户修改自己的密码:需验证当前密码。"""
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    old = data.get("old_password") or ""
    new = str(data.get("new_password") or "")
    if len(new) < 6:
        return jsonify({"error": "新密码至少 6 位"}), 400
    me = _session_user(request)
    conn = _conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE id=?",
                           (me["id"],)).fetchone()
        if not row or not hmac.compare_digest(
                _hash_pwd(old, row["salt"] or ""), row["pass_hash"] or ""):
            log.warning("change_password: wrong old password for %s",
                        row["username"] if row else "?")
            return jsonify({"error": "当前密码不正确"}), 400
        salt = secrets.token_hex(8)
        conn.execute("UPDATE users SET salt=?, pass_hash=? WHERE id=?",
                     (salt, _hash_pwd(new, salt), row["id"]))
        conn.commit()
        log.info("password changed by self: %s", row["username"])
        return jsonify({"ok": True})
    finally:
        conn.close()


@app.route("/api/users/set_password", methods=["POST", "OPTIONS"])
def users_set_password():
    """管理员重置/修改玩家密码。

    body: {"username", "reset": true}          → 重置为预置密码
          {"username", "new_password": "..."}  → 设为指定新密码(≥6位)
    仅可操作 player 角色(或管理员自己);其他管理员的密码不可代改。
    """
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    username = (data.get("username") or "").strip()
    me = _session_user(request)
    conn = _conn()
    try:
        row = conn.execute("SELECT * FROM users WHERE username=?",
                           (username,)).fetchone()
        if not row:
            return jsonify({"error": "用户不存在"}), 404
        if row["role"] == "admin" and (not me
                                       or row["username"] != me["username"]):
            return jsonify({"error": "只能修改玩家(player)的密码"}), 400
        if data.get("reset"):
            pwd = DEFAULT_USER_PASS
        else:
            pwd = str(data.get("new_password") or "")
            if len(pwd) < 6:
                return jsonify({"error": "新密码至少 6 位"}), 400
        salt = secrets.token_hex(8)
        conn.execute("UPDATE users SET salt=?, pass_hash=? WHERE id=?",
                     (salt, _hash_pwd(pwd, salt), row["id"]))
        conn.commit()
        log.info("password %s for user %s by %s",
                 "reset" if data.get("reset") else "changed", username,
                 me["username"] if me else "?")
        return jsonify({"ok": True, "username": username,
                        "reset": bool(data.get("reset"))})
    finally:
        conn.close()


@app.route("/api/profile", methods=["POST", "OPTIONS"])
def profile_update():
    """登录用户更新自己的资料:签名(form.signature)/头像(form.file)。"""
    if request.method == "OPTIONS":
        return "", 204
    me = _session_user(request)
    conn = _conn()
    try:
        sig = request.form.get("signature")
        if sig is not None:
            conn.execute("UPDATE users SET signature=? WHERE id=?",
                         (sig.strip()[:100], me["id"]))
        crop = request.form.get("avatar_crop")
        if crop is not None:          # 可只调裁剪不重传文件(GIF 原图保留)
            crop = crop.strip()
            if crop and not _valid_crop(crop):
                return jsonify({"error": "avatar_crop 参数无效"
                                         "(zoom 0.5~8, dx/dy -300~300)"}), 400
            conn.execute("UPDATE users SET avatar_crop=? WHERE id=?",
                         (crop, me["id"]))
        f = request.files.get("file")
        if f is not None and f.filename:
            ext = os.path.splitext(f.filename)[1].lower()
            magic = AVATAR_EXTS.get(ext)
            if magic is None:
                return jsonify({"error": "头像仅支持 png/jpg/jpeg/gif/webp"}), 400
            raw = f.read(MAX_AVATAR_BYTES + 1)
            if len(raw) > MAX_AVATAR_BYTES:
                return jsonify({"error": "头像过大(>2MB)"}), 400
            if not raw.startswith(magic):
                return jsonify({"error": "文件内容与扩展名不符(不是有效图片)"}), 400
            os.makedirs(AVATAR_DIR, exist_ok=True)
            name = f"u{me['id']}_{int(time.time())}{ext}"
            with open(os.path.join(AVATAR_DIR, name), "wb") as fp:
                fp.write(raw)
            old = me.get("avatar") or ""
            conn.execute("UPDATE users SET avatar=? WHERE id=?",
                         (name, me["id"]))
            if old:
                try:
                    os.remove(os.path.join(AVATAR_DIR, os.path.basename(old)))
                except OSError:
                    pass
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id=?",
                           (me["id"],)).fetchone()
        return jsonify(_user_out(dict(row)))
    finally:
        conn.close()


def _best5(board: str, hole: str) -> tuple[str, list[str]]:
    """board+hole 共 7 张中选最佳五张,返回 (牌型名, [5张牌面串])。"""
    from pipeline import handparse as hp
    toks = [t for t in (board or "").split() if t]
    toks += [t.strip() for t in (hole or "").split(",") if t.strip()]
    cards = []
    for t in toks:
        try:
            cards.append((hp.RANK_MAP[t[:-1]], t[-1], t))
        except (KeyError, IndexError):
            continue
    if len(cards) < 5:
        return "", toks[:5]
    best, best_combo = None, None
    for combo in itertools.combinations(cards, 5):
        ev = hp.eval5([(r, s) for r, s, _ in combo])
        if best is None or ev > best:
            best, best_combo = ev, combo
    return hp.cat_name(best), [t for _, _, t in best_combo]


def _compute_highlights(conn, ident: str) -> dict:
    """按归一化身份计算:生涯概览 + 高光 Pot + 生涯最大牌面(五张牌)。

    高光 Pot = 该玩家赢下的最大底池;最大牌面 = 全部摊牌中牌型最高的一手
    (平级取底池更大),cards5 为 7 张选出的最佳五张。
    """
    out: dict = {"identity": ident, "nick": "", "career": None,
                 "highlight_pot": None, "best_hand": None}
    c = conn.execute("SELECT nick, games, hands, net_ledger, buyin, "
                     "rebuys, first_seen, last_seen FROM player_career "
                     "WHERE identity=?", (ident,)).fetchone()
    if c:
        out["career"] = dict(c)
        out["nick"] = c["nick"] or ident
    ids = [r[0] for r in conn.execute(
        "SELECT player_id FROM player_aliases WHERE identity=?", (ident,))]
    if not ids:
        return out
    idset = set(ids)
    marks = ",".join("?" * len(ids))
    gids_sub = (f"SELECT DISTINCT gid FROM ledger_records "
                f"WHERE player_id IN ({marks})")
    # --- 高光 Pot:赢下的最大底池 ---
    r = conn.execute(
        f"SELECT h.gid, h.hand_number, h.hand_id, h.started_at, h.pot, "
        f"h.board, h.showdown_json, hp.cards, hp.collected, hp.net, "
        f"g.game_date "
        f"FROM hand_players hp "
        f"JOIN hands h ON h.gid=hp.gid AND h.hand_number=hp.hand_number "
        f"JOIN games g ON g.gid=h.gid "
        f"WHERE h.gid IN ({gids_sub}) AND hp.player_id IN ({marks}) "
        f"AND hp.collected>0 ORDER BY h.pot DESC LIMIT 1",
        ids + ids).fetchone()
    if r:
        sd = json.loads(r["showdown_json"] or "{}")
        cat = next((s.get("cat", "") for pid, s in sd.items()
                    if pid in idset and s.get("cat")), "")
        c5 = _best5(r["board"], r["cards"])
        out["highlight_pot"] = {
            "gid": r["gid"], "hand_number": r["hand_number"],
            "hand_id": r["hand_id"] or "",
            "date": r["game_date"], "pot": r["pot"],
            "won": r["collected"], "net": r["net"],
            "cat": cat or c5[0], "cards5": c5[1],
            "board": r["board"] or "", "hole": r["cards"] or ""}
    # --- 生涯最大牌面:所有摊牌里牌型最高的一手(平级取底池更大) ---
    rows = conn.execute(
        f"SELECT h.gid, h.hand_number, h.hand_id, h.pot, h.board, "
        f"h.showdown_json, g.game_date FROM hands h "
        f"JOIN games g ON g.gid=h.gid "
        f"WHERE h.gid IN ({gids_sub}) AND h.showdown_json IS NOT NULL "
        f"AND h.showdown_json NOT IN ('', '{{}}')", ids).fetchall()
    best_rank, best_pot = -1, -1.0
    for r2 in rows:
        sd = json.loads(r2["showdown_json"] or "{}")
        for pid, s in sd.items():
            if pid not in idset:
                continue
            rank = CAT_ORDER.get(s.get("cat", ""), -1)
            if rank < 0:
                continue
            if (rank, r2["pot"]) > (best_rank, best_pot):
                c5 = _best5(r2["board"], s.get("cards", ""))
                out["best_hand"] = {
                    "gid": r2["gid"], "hand_number": r2["hand_number"],
                    "hand_id": r2["hand_id"] or "",
                    "date": r2["game_date"], "pot": r2["pot"],
                    "cat": s.get("cat", ""), "cards5": c5[1],
                    "board": r2["board"] or "",
                    "hole": s.get("cards", ""),
                    "result": s.get("result", "")}
                best_rank, best_pot = rank, r2["pot"]
    return out


@app.route("/api/my_highlights")
def my_highlights():
    """当前登录用户的生涯概览 + 高光 Pot + 生涯最大牌面(五张牌)。"""
    me = _session_user(request)
    if not me:
        return jsonify({"error": "需要登录", "need_admin": True}), 401
    ident = me["identity"] or db.identity_of(me["username"])
    conn = _conn()
    try:
        out = _compute_highlights(conn, ident)
        out.update({"username": me["username"], "role": me["role"],
                    "signature": me["signature"] or "",
                    "avatar_url": _avatar_url(me),
                    "avatar_crop": me["avatar_crop"] or "",
                    "linked_user": True})
        return jsonify(out)
    finally:
        conn.close()


@app.route("/api/highlights/<identity>")
def highlights(identity):
    """公开:任意玩家的生涯高光 + 关联账号签名/头像(玩家档案弹窗用)。"""
    conn = _conn()
    try:
        out = _compute_highlights(conn, identity)
        u = conn.execute(
            "SELECT signature, avatar, avatar_crop FROM users WHERE identity=?",
            (identity,)).fetchone()
        out["signature"] = (u["signature"] if u else "") or ""
        out["avatar_url"] = _avatar_url(dict(u)) if u else ""
        out["avatar_crop"] = (u["avatar_crop"] if u else "") or ""
        out["linked_user"] = bool(u)
        return jsonify(out)
    finally:
        conn.close()


@app.route("/api/clear_day", methods=["POST", "OPTIONS"])
def clear_day():
    """管理员清空某日全部数据(库内记录 + 缓存/ledger/复盘文件),可重新导入。

    body: {"date": "YYYY-MM-DD", "confirm": "<同 date>"} — confirm 必须
    原样填入日期,防误删。
    """
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    date = (data.get("date") or "").strip()
    confirm = (data.get("confirm") or "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
        return jsonify({"error": "date 格式应为 YYYY-MM-DD"}), 400
    if confirm != date:
        return jsonify({"error": "请在确认框原样输入日期以确认清空"}), 400
    me = _session_user(request)
    conn = _conn()
    try:
        gids = [r[0] for r in conn.execute(
            "SELECT gid FROM games WHERE game_date=?", (date,))]
        if not gids:
            return jsonify({"error": f"{date} 没有对局数据"}), 404
        marks = ",".join("?" * len(gids))
        for t in ("ai_reviews", "profile_history", "game_player_stats",
                  "hand_players", "hands", "ledger_records"):
            conn.execute(f"DELETE FROM {t} WHERE gid IN ({marks})", gids)
        conn.execute("DELETE FROM games WHERE game_date=?", (date,))
        conn.execute("DELETE FROM player_day_stats WHERE game_date=?", (date,))
        conn.execute("DELETE FROM player_aliases WHERE player_id NOT IN "
                     "(SELECT DISTINCT player_id FROM ledger_records)")
        conn.commit()
        ingest.rebuild_all_careers(conn)
        ingest.rebuild_day_stats(conn)
        rank.rebuild_all(conn)
        db.sync_legacy_player_records(conn)
        _seed_users(conn)      # 生涯变化后补建可能新出现的玩家账号
    finally:
        conn.close()
    for gid in gids:           # 清缓存与报告文件,保证可干净重导
        shutil.rmtree(os.path.join(ROOT, "data", "raw", gid),
                      ignore_errors=True)
        try:
            os.remove(os.path.join(fetcher.LEDGER_DIR, f"ledger_{gid}.csv"))
        except OSError:
            pass
        for d in glob.glob(os.path.join(REPORTS_ROOT, "*", "games", gid)):
            shutil.rmtree(d, ignore_errors=True)
    log.warning("clear_day date=%s games=%d gids=%s by=%s", date, len(gids),
                gids, me["username"] if me else "?")
    return jsonify({"ok": True, "date": date,
                    "deleted_games": len(gids), "gids": gids})


@app.route("/api/jobs/<gid>")
def job_status(gid):
    with JOBS_LOCK:
        j = dict(JOBS.get(gid) or {})
    if not j:
        conn = _conn()
        has = conn.execute("SELECT 1 FROM games WHERE gid=?", (gid,)).fetchone()
        conn.close()
        j = {"state": "idle", "in_db": bool(has)}
    return jsonify(j)


@app.route("/api/health")
def health():
    conn = _conn()
    n_games = conn.execute("SELECT COUNT(*) FROM games").fetchone()[0]
    n_players = conn.execute("SELECT COUNT(*) FROM player_career").fetchone()[0]
    conn.close()
    return jsonify({"ok": True, "games": n_games, "players": n_players,
                    "time": db.now_str()})


# --------------------------------------------------------------------------- #
# 查询接口
# --------------------------------------------------------------------------- #

@app.route("/api/games")
def games():
    conn = _conn()
    rows = conn.execute(
        "SELECT g.*, (SELECT COUNT(DISTINCT COALESCE(a.identity, l.player_id)) "
        "FROM ledger_records l LEFT JOIN player_aliases a "
        "ON a.player_id = l.player_id "
        "WHERE l.gid=g.gid) AS n_players FROM games g "
        "ORDER BY g.game_date DESC, g.gid").fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


def _advice_for(row: dict):
    image, style, advice, summary = profiles.classify(row)
    return image, style, advice, summary


@app.route("/api/game/<gid>")
def game(gid):
    conn = _conn()
    g = conn.execute("SELECT * FROM games WHERE gid=?", (gid,)).fetchone()
    if not g:
        conn.close()
        return jsonify({"error": "对局不存在,请先 POST /api/analyze"}), 404
    stats = [dict(r) for r in conn.execute(
        "SELECT * FROM game_player_stats WHERE gid=? "
        "ORDER BY net_ledger DESC", (gid,)).fetchall()]
    for s in stats:
        image, style, advice, summary = _advice_for(s)
        s["image"] = image
        s["traits"] = style.get("traits", [])
        s["advice"] = advice
        s["summary"] = summary
    # PNPP 总分 + 本局涨幅(rank_history 中该局快照与上一局的差值;
    # 本局无手牌日志/未计入 rank 时为空)
    for s in stats:
        pr = conn.execute("SELECT score FROM player_rank WHERE identity=?",
                          (s["identity"],)).fetchone()
        s["pnpp"] = round(pr["score"], 1) if pr else None
        gain = None
        if pr:
            prev = 0.0
            for hr in conn.execute(
                    "SELECT gid, score FROM rank_history WHERE identity=? "
                    "ORDER BY rowid", (s["identity"],)):
                if hr["gid"] == gid:
                    gain = hr["score"] - prev
                    break
                prev = hr["score"]
        s["pnpp_gain"] = round(gain, 1) if gain is not None else None
    top_pots = [dict(r) for r in conn.execute(
        "SELECT hand_number, hand_id, started_at, pot, board, winners_json, "
        "showdown_json FROM hands WHERE gid=? ORDER BY pot DESC LIMIT 10",
        (gid,)).fetchall()]
    for t in top_pots:
        t["winners"] = json.loads(t.pop("winners_json") or "[]")
        t["showdown"] = json.loads(t.pop("showdown_json") or "{}")
    # 狗运局:赢家在关键全下时刻赢率 <12% 的手牌(不看底池大小);
    # 含两类:自己全下获胜 / 跟注别人的全下、当时落后却获胜
    lucky = []
    for r in conn.execute(
            "SELECT hand_number, started_at, pot, board, luck_json FROM hands "
            "WHERE gid=? AND luck_json IS NOT NULL "
            "AND luck_json!='[]'", (gid,)).fetchall():
        for e in json.loads(r["luck_json"] or "[]"):
            if (e.get("eq_pct") if e.get("eq_pct") is not None else 100) < 12:
                lucky.append({**e, "hand_number": r["hand_number"],
                              "started_at": r["started_at"], "pot": r["pot"],
                              "board_final": r["board"]})
    lucky.sort(key=lambda x: (x["hand_number"], x["eq_pct"]))

    allins = [dict(r) for r in conn.execute(
        "SELECT hp.hand_number, h.hand_id, hp.nick, hp.net, hp.cards, "
        "h.pot, h.board "
        "FROM hand_players hp JOIN hands h "
        "ON h.gid=hp.gid AND h.hand_number=hp.hand_number "
        "WHERE hp.gid=? AND hp.allin=1 ORDER BY ABS(hp.net) DESC LIMIT 20",
        (gid,)).fetchall()]
    conn.close()
    return jsonify({"game": dict(g), "stats": stats,
                    "top_pots": top_pots, "allins": allins,
                    "lucky_hands": lucky})


@app.route("/api/game/<gid>/series")
def game_series(gid):
    conn = _conn()
    rows = conn.execute(
        "SELECT hp.hand_number, hp.player_id, hp.nick, hp.net, "
        "COALESCE(a.identity, hp.player_id) AS identity "
        "FROM hand_players hp LEFT JOIN player_aliases a "
        "ON a.player_id = hp.player_id "
        "WHERE hp.gid=? ORDER BY hp.hand_number", (gid,)).fetchall()
    conn.close()
    # 同名玩家(一局多个平台 ID)合并为一条曲线:先按手聚合再累计
    per: dict[str, dict] = {}
    for r in rows:
        s = per.setdefault(r["identity"],
                           {"nick": r["nick"], "pids": set(), "by_hand": {}})
        s["pids"].add(r["player_id"])
        s["by_hand"][r["hand_number"]] = \
            s["by_hand"].get(r["hand_number"], 0.0) + (r["net"] or 0)
    series = []
    for ident, s in per.items():
        cum, points = 0.0, []
        for h in sorted(s["by_hand"]):
            cum += s["by_hand"][h]
            points.append([h, round(cum, 1)])
        series.append({"player_id": ",".join(sorted(s["pids"])),
                       "identity": ident,
                       "nick": db.display_nick(s["nick"]) or ident,
                       "points": points})
    return jsonify({"gid": gid, "series": series})


@app.route("/api/game/<gid>/review")
def game_review(gid):
    best, best_date = None, ""
    if os.path.isdir(REPORTS_ROOT):
        for d in sorted(os.listdir(REPORTS_ROOT), reverse=True):
            p = os.path.join(REPORTS_ROOT, d, "games", gid, f"复盘_{gid}.md")
            if os.path.exists(p):
                best, best_date = p, d
                break
    if not best:
        return jsonify({"error": "复盘文档尚未生成"}), 404
    with open(best, encoding="utf-8") as f:
        return jsonify({"gid": gid, "date": best_date, "markdown": f.read()})


# --------------------------------------------------------------------------- #
# AI 复盘(Claude):每局仅一次,点击即锁定,内容入库
# --------------------------------------------------------------------------- #

@app.route("/api/ai_review", methods=["POST", "OPTIONS"])
def ai_review_start():
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    target = (data.get("target") or data.get("url") or data.get("gid")
              or request.args.get("target") or "")
    force = bool(data.get("force"))   # 管理员重新生成:覆盖旧复盘
    if not target:
        return jsonify({"error": "缺少 target(url 或 gid)"}), 400
    try:
        gid = ps.parse_game_id(target)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    conn = _conn()
    if not conn.execute("SELECT 1 FROM games WHERE gid=?",
                        (gid,)).fetchone():
        conn.close()
        return jsonify({"error": "该局尚未入库,请先运行分析"}), 404
    started, st = ai_review.try_mark_running(conn, gid, force=force)
    conn.close()

    if started:
        log.info("ai_review enqueued gid=%s force=%s from %s", gid, force,
                 request.remote_addr)
        threading.Thread(target=ai_review.run_review, args=(gid, DB_PATH),
                         daemon=True, name=f"ai-review-{gid}").start()
        return jsonify({"gid": gid, "status": "running",
                        "requested_at": (st or {}).get("requested_at")})
    if st and st["status"] == "done":
        return jsonify({"error": "该局已进行过 AI 分析(每局仅限一次)",
                        "status": "done"}), 409
    return jsonify({"gid": gid, "status": (st or {}).get("status", "running"),
                    "note": "AI 分析进行中或已完成"})


@app.route("/api/ai_review/<gid>")
def ai_review_status(gid):
    conn = _conn()
    st = ai_review.get_status(conn, gid)
    conn.close()
    if not st:
        return jsonify({"gid": gid, "status": "none"})
    return jsonify(st)


@app.route("/api/players")
def players():
    conn = _conn()
    careers = conn.execute(
        "SELECT * FROM player_career ORDER BY net_ledger DESC").fetchall()
    # 关联用户账号的签名/头像(按归一化身份),展示在玩家档案与生涯榜
    umap = {r["identity"]: dict(r) for r in conn.execute(
        "SELECT identity, signature, avatar, avatar_crop FROM users "
        "WHERE identity IS NOT NULL AND identity != ''")}
    out = []
    for c in careers:
        u = umap.get(c["identity"])
        cs = ingest.career_stats(conn, c["identity"])
        image, style, advice, summary = _advice_for(cs)
        h = conn.execute(
            "SELECT image, game_date FROM profile_history "
            "WHERE identity=? AND image != '' "
            "ORDER BY game_date DESC, id DESC LIMIT 1",
            (c["identity"],)).fetchone()
        out.append({
            "identity": c["identity"], "nick": c["nick"],
            "signature": (u or {}).get("signature", ""),
            "avatar_url": _avatar_url(u) if u else "",
            "avatar_crop": (u or {}).get("avatar_crop", ""),
            "linked_user": bool(u),
            "aliases": json.loads(c["aliases"] or "[]"),
            "games": c["games"], "hands": c["hands"],
            "net_ledger": c["net_ledger"], "buyin": c["buyin"],
            "rebuys": c["rebuys"],
            "first_seen": c["first_seen"], "last_seen": c["last_seen"],
            "vpip_pct": cs.get("vpip_pct"), "pfr_pct": cs.get("pfr_pct"),
            "threebet_pct": cs.get("threebet_pct"), "af": cs.get("af"),
            "cbet_pct": cs.get("cbet_pct"), "wtsd_pct": cs.get("wtsd_pct"),
            "wsd_pct": cs.get("wsd_pct"), "bb100": cs.get("bb100"),
            "image": image, "traits": style.get("traits", []),
            "advice": advice, "summary": summary,
            "last_image": h["image"] if h else "",
            "last_image_date": h["game_date"] if h else "",
        })
    conn.close()
    return jsonify(out)


def _pnpp_top_games(conn, identity: str) -> list:
    """PNPP 最佳场次(osu! 式):按单场得分降序取前 TOP_N 场,附权重与加权贡献。"""
    rows = conn.execute(
        "SELECT gid, game_date, gain FROM rank_history WHERE identity=?",
        (identity,)).fetchall()
    ranked = sorted(rows, key=lambda r: (r["gain"] or 0.0),
                    reverse=True)[:rank.C["TOP_N"]]
    decay = rank.C["DECAY"]
    out = []
    for k, r in enumerate(ranked):
        w = decay ** k
        g = round(r["gain"] or 0.0, 1)
        out.append({"rank": k + 1, "gid": r["gid"], "date": r["game_date"],
                    "gain": g, "weight": round(w, 4),
                    "contrib": round(g * w, 1)})
    return out


@app.route("/api/rank")
def rank_board():
    """PNPP 水平分排行:分数/趋势/手数/运气调整bb100/峰值 + 逐局曲线。

    公开读接口;非零和累计制,只统计有手牌日志的手(详见 pipeline/rank.py)。
    """
    conn = _conn()
    rows = [dict(r) for r in conn.execute(
        "SELECT * FROM player_rank ORDER BY score DESC, games_ranked DESC")]
    umap = {r["identity"]: dict(r) for r in conn.execute(
        "SELECT identity, signature, avatar, avatar_crop FROM users "
        "WHERE identity IS NOT NULL AND identity != ''")}
    hist: dict[str, list] = {}
    for r in conn.execute(
            "SELECT identity, game_date, score FROM rank_history "
            "ORDER BY identity, rowid"):
        hist.setdefault(r["identity"], []).append(
            [r["game_date"], r["score"]])
    conn.close()
    for r in rows:
        u = umap.get(r["identity"])
        r["avatar_url"] = _avatar_url(u) if u else ""
        r["avatar_crop"] = (u or {}).get("avatar_crop", "")
        r["signature"] = (u or {}).get("signature", "")
        r["linked_user"] = bool(u)
        r["history"] = hist.get(r["identity"], [])
    return jsonify({"players": rows, "config": rank.public_config(),
                    "version": rank.VERSION})


@app.route("/api/rank/<identity>")
def rank_detail(identity):
    """Rank 详情:PNPP v1.2 分数加权分解 + 最佳场次明细 + 六维能力多边形(公开读)。

    PNPP = 历史最佳 50 场(单场得分 = 经验PP + 技术PP)按 0.95^(k-1) 加权求和;
    分解恒等式:score = 加权经验PP + 加权技术PP;
    top_games 给出入选场次的日期/单场分/权重/贡献,50 场以外不参与。
    """
    conn = _conn()
    pr = conn.execute("SELECT * FROM player_rank WHERE identity=?",
                      (identity,)).fetchone()
    if not pr:
        conn.close()
        return jsonify({"error": "该玩家暂无 Rank 数据(需有手牌日志)"}), 404
    pr = dict(pr)
    career = conn.execute("SELECT * FROM player_career WHERE identity=?",
                          (identity,)).fetchone()
    hist = [dict(r) for r in conn.execute(
        "SELECT gid, game_date, score, net_bb, gain FROM rank_history "
        "WHERE identity=? ORDER BY rowid", (identity,))]
    u = conn.execute("SELECT signature, avatar, avatar_crop FROM users "
                     "WHERE identity=?", (identity,)).fetchone()
    top_n, decay = rank.C["TOP_N"], rank.C["DECAY"]
    top_games = _pnpp_top_games(conn, identity)
    conn.close()

    h = pr["hands_ranked"] or 0
    games = pr.get("games_ranked") or 0
    breakdown = {"exp_pp": round(pr.get("exp_pp") or 0.0, 1),
                 "tech_pp": round(pr.get("tech_pp") or 0.0, 1),
                 "score": pr["score"], "games": games, "hands": h,
                 "top_n": top_n, "decay": decay,
                 "counted": len(top_games)}
    comp = json.loads(pr.get("comp_json") or "{}")

    # --- 六维能力多边形(全部由库内数据客观计算,0~100)---
    c = dict(career) if career else {}
    hc = c.get("hands") or 0

    def _pct(n, d):
        return (100.0 * (n or 0) / d) if d else None

    def _cl(v, lo=0.0, hi=100.0):
        return max(lo, min(hi, v))

    vpip_pct = _pct(c.get("vpip"), hc)
    pfr_pct = _pct(c.get("pfr"), hc)
    af = c.get("af")
    wsd_pct = _pct(c.get("wsd"), c.get("wtsd"))
    # 稳定性 = 局胜率(正收益局占比)。纯累加制下分数恒涨,不能再用
    # 分数增量衡量;按 40% 先验做轻微收缩,防小样本(1局1胜=100%)失真
    wins = sum(1 for r in hist if (r["net_bb"] or 0) > 0)
    ng = len(hist)
    consistency = (100.0 * (wins + 2) / (ng + 5)) if ng else None
    adj100 = pr.get("adj_bb100")
    # 六维与 PNPP v1.1 同口径:攻击/摊牌/选牌直接取 comp_json 的组件局均值
    # (0~1 → 0~100)。旧口径「选牌 = f(VPIP-PFR 差)」在松桌几乎人人 0 分,
    # 废弃;缺失组件记中性 50,不制造假零分
    def _cv(k):
        v = comp.get(k)
        return (v if v is not None else 0.5) * 100.0

    axes = [
        {"name": "盈利", "value": round(_cl(50 + (adj100 or 0) / 6.0), 1),
         "detail": None if adj100 is None else f"调整后 {adj100:+.0f} bb/100"},
        {"name": "攻击", "value": round(_cl((_cv("pfr") + _cv("af")) / 2), 1),
         "detail": None if pfr_pct is None else
         (f"PFR {pfr_pct:.0f}% · AF {af:.1f}" if af is not None
          else f"PFR {pfr_pct:.0f}%")},
        {"name": "摊牌", "value": round(_cl(_cv("wsd")), 1),
         "detail": None if wsd_pct is None else f"W$SD {wsd_pct:.0f}%"},
        {"name": "选牌", "value": round(_cl(_cv("vpip")), 1),
         "detail": None if vpip_pct is None else
         f"VPIP {vpip_pct:.0f}% · 入池纪律组件"},
        {"name": "稳定", "value": round(consistency, 1)
         if consistency is not None else 0,
         "detail": None if consistency is None
         else f"局胜率 {wins}/{ng} 局正收益"},
        {"name": "经验", "value": round(_cl(games * 4.0), 1),
         "detail": f"计分 {games} 局"},
    ]

    return jsonify({
        "identity": identity, "nick": pr["nick"], "score": pr["score"],
        "trend": pr["trend"], "peak": pr["peak"], "hands_ranked": h,
        "provisional": bool(pr["provisional"]),
        "adj_bb100": pr.get("adj_bb100"), "bb100": pr.get("bb100"),
        "avatar_url": _avatar_url(dict(u)) if u else "",
        "avatar_crop": (u["avatar_crop"] if u else "") or "",
        "signature": (u["signature"] if u else "") or "",
        "linked_user": bool(u),
        "breakdown": breakdown, "comp": comp, "axes": axes,
        "top_games": top_games,
        "history": [[r["game_date"], r["score"]] for r in hist],
        "config": rank.public_config(),
    })


@app.route("/api/seats")
def seats():
    """今日位次:最近统计日按净盈亏大小给全体玩家排座次(公开读)。

    排序:当日净盈亏降序;当日无记录的玩家排末尾(按 PNPP 总分降序)。
    屏蔽与重编号在前端完成(模态框),屏蔽名单按统计日存 localStorage。
    """
    conn = _conn()
    row = conn.execute(
        "SELECT game_date FROM player_day_stats WHERE games > 0 "
        "ORDER BY game_date DESC LIMIT 1").fetchone()
    date = row["game_date"] if row else None
    day = {r["identity"]: r["net_ledger"] for r in conn.execute(
        "SELECT identity, net_ledger FROM player_day_stats "
        "WHERE game_date=?", (date,))} if date else {}
    pnpp = {r["identity"]: r["score"] for r in
            conn.execute("SELECT identity, score FROM player_rank")}
    umap = {r["identity"]: dict(r) for r in conn.execute(
        "SELECT identity, signature, avatar, avatar_crop FROM users "
        "WHERE identity IS NOT NULL AND identity != ''")}
    rows = [dict(r) for r in conn.execute(
        "SELECT identity, nick FROM player_career")]
    conn.close()
    players = []
    for r in rows:
        ident = r["identity"]
        u = umap.get(ident)
        players.append({
            "identity": ident, "nick": r["nick"],
            "net": day.get(ident),
            "pnpp": pnpp.get(ident),
            "avatar_url": _avatar_url(u) if u else "",
            "avatar_crop": (u or {}).get("avatar_crop") or "",
            "linked_user": bool(u),
        })
    players.sort(key=lambda p: (p["net"] is None, -(p["net"] or 0.0),
                                -(p["pnpp"] or 0.0)))
    return jsonify({"date": date, "players": players})


@app.route("/api/player/<identity>")
def player(identity):
    conn = _conn()
    cs = ingest.career_stats(conn, identity)
    if not cs:
        conn.close()
        return jsonify({"error": "玩家不存在"}), 404
    image, style, advice, summary = _advice_for(cs)
    gps = [dict(r) for r in conn.execute(
        "SELECT * FROM game_player_stats WHERE identity=? "
        "ORDER BY game_date DESC", (identity,)).fetchall()]
    per_game = report._merge_stats_by_gid(gps)
    hist = [dict(r) for r in conn.execute(
        "SELECT * FROM profile_history WHERE identity=? "
        "ORDER BY game_date, id", (identity,)).fetchall()]
    evo_summary, evo_points = profiles.describe_evolution(hist)
    daily = [dict(r) for r in conn.execute(
        "SELECT * FROM player_day_stats WHERE identity=? "
        "ORDER BY game_date DESC", (identity,)).fetchall()]
    ids = cs.get("id_list") or []
    u = conn.execute(
        "SELECT signature, avatar, avatar_crop FROM users WHERE identity=?",
        (identity,)).fetchone()
    top_games = _pnpp_top_games(conn, identity)
    conn.close()
    return jsonify({
        "career": cs, "image": image, "traits": style.get("traits", []),
        "advice": advice, "summary": summary,
        "per_game": per_game, "history": hist, "daily": daily,
        "evolution": {"summary": evo_summary, "points": evo_points},
        "ids": ids,
        "top_games": top_games,
        "signature": (u["signature"] if u else "") or "",
        "avatar_url": _avatar_url(dict(u)) if u else "",
        "avatar_crop": (u["avatar_crop"] if u else "") or "",
        "linked_user": bool(u),
    })


WEBUI_DIR = os.path.join(ROOT, "webui")
AUTH_DIR = os.path.join(ROOT, "auth")
SHARED_DIR = os.path.join(ROOT, "shared")
EXT_DIR = os.path.join(ROOT, "extension")


def _safe_login_next(raw, default="/ui/"):
    """统一登录后的回跳地址:仅允许同源 /ui 与 /game 路径,防止开放重定向。"""
    raw = (raw or "").strip()
    if not raw:
        return default
    if any(ord(c) < 32 or ord(c) == 127 or c == "\\" for c in raw):
        return default
    try:
        u = urlsplit(raw)
    except ValueError:
        return default
    if u.scheme or u.netloc:
        return default
    path = u.path or ""
    if not path.startswith("/") or path.startswith("//"):
        return default
    if "%" in path or ".." in path.split("/"):
        return default
    if path in ("/login", "/login/") or path.startswith("/auth/"):
        return default
    if not (path == "/ui" or path.startswith("/ui/")
            or path == "/game" or path.startswith("/game/")):
        return default
    return path + (("?" + u.query) if u.query else "")


def _login_redirect_target():
    return request.path + (("?" + request.query_string.decode("utf-8"))
                           if request.query_string else "")


def _page_login_redirect():
    """页面级统一认证守卫:未登录跳转独立登录页,登录后回到原页面。"""
    if _session_user(request) is not None:
        return None
    target = _safe_login_next(_login_redirect_target())
    return redirect("/login?next=" + quote(target, safe="/"))


@app.after_request
def _auth_assets_no_store(resp):
    if (request.path in ("/login", "/login/") or request.path.startswith("/auth/")
            or request.path.startswith("/shared/")):
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Expires"] = "0"
    return resp


@app.route("/login")
@app.route("/login/")
def login_page():
    """独立统一登录入口:看板与自研牌桌共用同一会话。"""
    nxt = _safe_login_next(request.args.get("next"))
    if _session_user(request) is not None:
        return redirect(nxt, code=302)
    return send_from_directory(AUTH_DIR, "login.html")


@app.route("/auth/<path:p>")
def auth_static(p):
    resp = send_from_directory(AUTH_DIR, p)
    if p.lower().endswith(".webp"):
        resp.headers["Content-Type"] = "image/webp"
    return resp


@app.route("/shared/<path:p>")
def shared_static(p):
    return send_from_directory(SHARED_DIR, p)


@app.route("/ui")
def ui_root():
    qs = request.query_string.decode("utf-8")
    return redirect("/ui/" + (("?" + qs) if qs else ""), code=302)


@app.route("/ui/")
@app.route("/ui/<path:p>")
def ui(p="index.html"):
    if p in ("", "index.html"):
        denied = _page_login_redirect()
        if denied is not None:
            return denied
    return send_from_directory(WEBUI_DIR, p)


@app.route("/api/extension/manifest")
def ext_manifest():
    """扩展更新清单(公开):版本号 + zip 地址。"""
    try:
        with open(os.path.join(EXT_DIR, "manifest.json"),
                  encoding="utf-8") as f:
            ver = json.load(f).get("version", "0")
    except (OSError, json.JSONDecodeError):
        ver = "0"
    return jsonify({"name": "PokerNow 数据复盘看板", "version": ver,
                    "zip": "/ext/pokernow-ext.zip"})


APK_DIR = os.path.join(ROOT, "apk", "dist")
BETA_APK_DIR = os.path.join(APK_DIR, "local")


@app.route("/beta/<name>")
def beta_apk(name):
    """Beta 安装包临时直链(Gitee 写入异常时备用)。"""
    base = os.path.basename(name)
    if not (base.startswith("YGEPN_2.0.0_Beta") and base.endswith(".apk")):
        abort(404)
    path = os.path.join(BETA_APK_DIR, base)
    if not os.path.isfile(path):
        abort(404)
    return send_file(path, as_attachment=True, download_name=base,
                     mimetype="application/vnd.android.package-archive")


# --------------------------------------------------------------------------- #
# 自研牌桌(2.0 Beta):静态页 + WebSocket 桥接(公网仅 8787 放行)
# --------------------------------------------------------------------------- #
GAME_WEB_DIR = os.path.join(ROOT, "game", "web")
GAME_WS_UPSTREAM = "ws://127.0.0.1:8001/ws"

@app.after_request
def _game_assets_no_store(resp):
    """牌桌是 WebView 壳加载的远端页面,静态资源禁止缓存,避免升级后仍用旧JS/CSS。"""
    if request.path.startswith("/game"):
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Expires"] = "0"
    return resp


_TEXT_TYPES = {
    "text/html", "text/css", "text/plain", "text/javascript",
    "application/javascript", "application/json", "application/xml",
    "image/svg+xml",
}


@app.after_request
def _gzip_text_response(resp):
    """压缩牌桌/API 的文本响应;WS 的 permessage-deflate 由 websockets 自动协商。"""
    if request.method == "HEAD" or resp.status_code != 200:
        return resp
    if resp.headers.get("Content-Encoding"):
        return resp
    if "gzip" not in request.headers.get("Accept-Encoding", "").lower():
        return resp
    ctype = (resp.content_type or "").split(";", 1)[0].strip().lower()
    if ctype not in _TEXT_TYPES:
        return resp
    try:
        if resp.direct_passthrough:
            resp.direct_passthrough = False
        data = resp.get_data()
    except Exception:
        return resp
    if len(data) < 1024:
        return resp
    packed = gzip.compress(data, compresslevel=6)
    if len(packed) >= len(data) * 0.96:
        return resp
    resp.set_data(packed)
    resp.headers["Content-Encoding"] = "gzip"
    resp.headers["Content-Length"] = str(len(packed))
    resp.headers["Vary"] = "Accept-Encoding"
    return resp

try:
    from flask_sock import Sock
    _game_sock = Sock(app)
except Exception:                                  # noqa: BLE001
    _game_sock = None


def _game_require_login():
    """牌桌与回放均要求看板账号登录。"""
    if _session_user(request) is None:
        return jsonify({"error": "需要登录", "need_login": True}), 401
    return None


def _game_replayer_html(asset_base: str):
    path = os.path.join(GAME_WEB_DIR, "replayer.html")
    with open(path, encoding="utf-8") as f:
        html = f.read()
    return Response(html.replace("__ASSET_BASE__", asset_base),
                    mimetype="text/html")


@app.route("/game/api/hands")
def game_hands_api():
    denied = _game_require_login()
    if denied:
        return denied
    from game.handlog import recent_hands
    table = (request.args.get("table") or "").strip()
    try:
        limit = int(request.args.get("limit") or 40)
    except ValueError:
        limit = 40
    return jsonify({"t": "hands", "table": table,
                    "hands": recent_hands(table, limit)})


@app.route("/game/api/hand/<table>/<hand>")
def game_hand_api(table, hand):
    denied = _game_require_login()
    if denied:
        return denied
    from game.handlog import find_hand, with_text_log
    rec = find_hand(table, hand)
    if rec is None:
        return jsonify({"error": "手牌不存在或已清理"}), 404
    return jsonify({"t": "hand", "record": with_text_log(rec)})


@app.route("/game/api/weekly")
def game_weekly_api():
    """周排行榜:读取与 8001 共用的 SQLite(YGEPN_WEEKLY_DB)。"""
    denied = _game_require_login()
    if denied:
        return denied
    from game import weekly
    week = (request.args.get("week") or "cur").strip()
    try:
        limit = int(request.args.get("limit") or 20)
    except ValueError:
        limit = 20
    try:
        return jsonify({"t": "weekly", **weekly.leaderboard(week, limit)})
    except Exception:                              # noqa: BLE001
        log.exception("weekly api failed")
        return jsonify({"error": "周榜暂时不可用"}), 500


@app.route("/game/api/title_pref", methods=["GET", "POST"])
def game_title_pref():
    """称号展示开关:玩家自己决定是否在牌桌上挂称号。"""
    denied = _game_require_login()
    if denied:
        return denied
    from game import weekly
    try:
        if request.method == "POST":
            data = request.get_json(silent=True) or {}
            name = str(data.get("name") or "").strip()[:24]
            if not name:
                return jsonify({"error": "缺少昵称"}), 400
            show = bool(data.get("show"))
            weekly.set_pref(name, show)
            return jsonify({"t": "title_pref", "name": name, "show": show})
        name = str(request.args.get("name") or "").strip()[:24]
        return jsonify({"t": "title_pref", "name": name,
                        "show": weekly.get_pref(name) if name else True})
    except Exception:                              # noqa: BLE001
        log.exception("title pref failed")
        return jsonify({"error": "设置失败"}), 500


@app.route("/game/hand-replayer/game/<table>/hand/<hand>")
@app.route("/game/replayer")
def game_replayer(table=None, hand=None):
    denied = _page_login_redirect()
    if denied is not None:
        return denied
    return _game_replayer_html("/game/")


@app.route("/game")
def game_root():
    qs = request.query_string.decode("utf-8")
    return redirect("/game/" + (("?" + qs) if qs else ""), code=302)


@app.route("/game/")
@app.route("/game/<path:p>")
def game_static(p="index.html"):
    if p in ("", "index.html"):
        denied = _page_login_redirect()
        if denied is not None:
            return denied
    return send_from_directory(GAME_WEB_DIR, p)


if _game_sock is not None:
    @ _game_sock.route("/game/ws")
    def game_ws_bridge(ws):
        from websockets.sync.client import connect as ws_connect
        qs = request.query_string.decode("utf-8")
        url = GAME_WS_UPSTREAM + ("?" + qs if qs else "")
        headers = {}
        cookie = request.headers.get("Cookie")
        if cookie:
            headers["Cookie"] = cookie
        try:
            upstream = ws_connect(url, additional_headers=headers or None,
                                  open_timeout=5)
        except Exception as e:                      # noqa: BLE001
            log.warning("game ws upstream connect failed: %s", e)
            try:
                ws.close()
            except Exception:                       # noqa: BLE001
                pass
            return
        stop = threading.Event()

        def _reader():
            try:
                for msg in upstream:
                    if stop.is_set():
                        break
                    ws.send(msg)
            except Exception:                       # noqa: BLE001
                pass
            finally:
                try:
                    ws.close()
                except Exception:                   # noqa: BLE001
                    pass
        threading.Thread(target=_reader, daemon=True).start()
        try:
            while True:
                data = ws.receive()
                if data is None:
                    break
                upstream.send(data)
        except Exception:                           # noqa: BLE001
            pass
        finally:
            stop.set()
            try:
                upstream.close()
            except Exception:                       # noqa: BLE001
                pass


# ---- HTTP 长轮询兜底:某些网络/WebView 会阻断 WebSocket 升级,但 HTTPS 请求正常 ----
# 每个轮询会话在 Flask 侧保持一条到 8001 的上游 WS;浏览器用 GET /game/poll 取消息、
# POST /game/send 发消息,复用页面已有的 HTTPS/HTTP2 连接,协议与 WS 完全一致。
_GAME_POLL_SESSIONS = {}
_GAME_POLL_LOCK = threading.Lock()
_GAME_POLL_TTL = 75.0
_GAME_POLL_WAIT = 20.0
_GAME_POLL_REAPER_STARTED = False


def _game_poll_close(sess):
    if sess.get("closed"):
        return
    sess["closed"] = True
    sess["stop"].set()
    up = sess.get("upstream")
    if up is not None:
        try:
            up.close()
        except Exception:                           # noqa: BLE001
            pass


def _ensure_game_poll_reaper():
    global _GAME_POLL_REAPER_STARTED
    with _GAME_POLL_LOCK:
        if _GAME_POLL_REAPER_STARTED:
            return
        _GAME_POLL_REAPER_STARTED = True

    def _loop():
        while True:
            time.sleep(15)
            now = time.time()
            dead = []
            with _GAME_POLL_LOCK:
                for sid, sess in list(_GAME_POLL_SESSIONS.items()):
                    if sess.get("closed") or now - sess["last"] > _GAME_POLL_TTL:
                        _GAME_POLL_SESSIONS.pop(sid, None)
                        dead.append(sess)
            for sess in dead:
                _game_poll_close(sess)

    threading.Thread(target=_loop, daemon=True, name="game-poll-reaper").start()


def _game_poll_open(user, cookie):
    from websockets.sync.client import connect as ws_connect
    qs = request.query_string.decode("utf-8")
    url = GAME_WS_UPSTREAM + ("?" + qs if qs else "")
    headers = {"Cookie": cookie} if cookie else None
    upstream = ws_connect(url, additional_headers=headers, open_timeout=5)
    q = queue.Queue(maxsize=1000)
    sid = secrets.token_urlsafe(24)
    sess = {
        "sid": sid, "user": user, "q": q, "upstream": upstream,
        "send_lock": threading.Lock(), "stop": threading.Event(),
        "closed": False, "last": time.time(),
    }

    def _reader():
        try:
            for msg in upstream:
                if sess["stop"].is_set():
                    break
                if isinstance(msg, bytes):
                    msg = msg.decode("utf-8", "replace")
                try:
                    q.put_nowait(msg)
                except queue.Full:
                    try:
                        q.get_nowait()
                    except queue.Empty:
                        pass
                    try:
                        q.put_nowait(msg)
                    except queue.Full:
                        pass
        except Exception:                           # noqa: BLE001
            pass
        finally:
            sess["closed"] = True
            try:
                q.put_nowait(None)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(None)
                except Exception:                   # noqa: BLE001
                    pass

    threading.Thread(target=_reader, daemon=True,
                     name="game-poll-" + sid[:6]).start()
    with _GAME_POLL_LOCK:
        _GAME_POLL_SESSIONS[sid] = sess
    return sess


def _game_poll_user():
    row = _session_user(request)
    return row["username"] if row else None


@app.route("/game/poll")
def game_poll():
    user = _game_poll_user()
    if not user:
        return jsonify({"error": "需要登录", "need_login": True}), 401
    _ensure_game_poll_reaper()
    sid = request.args.get("sid", "")
    sess = None
    if sid:
        with _GAME_POLL_LOCK:
            s = _GAME_POLL_SESSIONS.get(sid)
            if s and not s.get("closed") and s["user"] == user:
                s["last"] = time.time()
                sess = s
    if sess is None:
        try:
            sess = _game_poll_open(user, request.headers.get("Cookie", ""))
        except Exception as e:                      # noqa: BLE001
            log.warning("game poll upstream connect failed: %s", e)
            return jsonify({"error": "牌桌服务连接失败,请重试"}), 503
    sid = sess["sid"]
    try:
        msg = sess["q"].get(timeout=_GAME_POLL_WAIT)
    except queue.Empty:
        msg = None
    sess["last"] = time.time()
    if msg is None:
        if sess["closed"]:
            return jsonify({"sid": sid, "msg": None, "closed": True})
        return jsonify({"sid": sid, "msg": None, "timeout": True})
    obj = None
    try:
        obj = json.loads(msg)
    except Exception:                               # noqa: BLE001
        pass
    return jsonify({"sid": sid, "msg": obj, "closed": bool(sess["closed"])})


@app.route("/game/send", methods=["POST"])
def game_send():
    user = _game_poll_user()
    if not user:
        return jsonify({"error": "需要登录", "need_login": True}), 401
    data = request.get_json(silent=True) or {}
    sid = str(data.get("sid") or "")
    msg = data.get("msg")
    if not isinstance(msg, dict):
        return jsonify({"error": "消息格式错误"}), 400
    with _GAME_POLL_LOCK:
        sess = _GAME_POLL_SESSIONS.get(sid)
        if not sess or sess.get("closed") or sess["user"] != user:
            return jsonify({"error": "会话已失效", "expired": True}), 410
        sess["last"] = time.time()
    try:
        with sess["send_lock"]:
            sess["upstream"].send(json.dumps(msg, ensure_ascii=False))
    except Exception:                               # noqa: BLE001
        return jsonify({"error": "连接已断开", "expired": True}), 410
    return jsonify({"ok": True})


@app.route("/api/app/manifest")
def app_manifest():
    """安卓壳(YGEPN)更新清单(公开):version.json 由 apk/build.sh 构建时生成,
    含 version_code/version_name/sha256/size/下载路径;每次请求读磁盘,发版零重启。"""
    try:
        with open(os.path.join(APK_DIR, "version.json"),
                  encoding="utf-8") as f:
            return jsonify(json.load(f))
    except (OSError, json.JSONDecodeError):
        return jsonify({"error": "no release"}), 404


@app.route("/api/app/download")
def app_download():
    """安卓壳最新 APK 下载(公开,同扩展 zip 的发布方式)。"""
    return send_from_directory(APK_DIR, "YGEPN.apk", as_attachment=True,
                               download_name="YGEPN.apk")


VOICE_ENV = os.path.join(ROOT, "service", "voice.env")


def _voice_conf():
    """读 service/voice.env 的 Agora 凭证(每次请求读磁盘,改配置免重启)。"""
    cfg = {}
    try:
        with open(VOICE_ENV, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    cfg[k.strip()] = v.strip()
    except OSError:
        pass
    return cfg


VOICE_ROOMS = {}      # channel -> {uid: {"name","avatar","ts"}} 语音房花名册(内存)
VOICE_TTL = 25        # 秒:心跳超时即剔除


def _voice_prune(room):
    now = time.time()
    for uid in [u for u, v in room.items() if now - v["ts"] > VOICE_TTL]:
        room.pop(uid, None)


def _avatar_of(username):
    """按用户名查看板头像 URL(与 /api/me 同口径),无头像返回空串。"""
    try:
        conn = _conn()
        try:
            row = conn.execute("SELECT * FROM users WHERE username=?",
                               (username,)).fetchone()
        finally:
            conn.close()
        if row:
            return _avatar_url(dict(row))
    except Exception:                                  # noqa: BLE001
        pass
    return ""


@app.route("/api/voice/heartbeat", methods=["POST", "OPTIONS"])
def voice_heartbeat():
    """客户端在语音房内每 10s 心跳一次,登记 uid→用户名/头像,供花名册展示。"""
    if request.method == "OPTIONS":
        return "", 204
    data = request.get_json(silent=True) or {}
    channel = (data.get("channel") or "").strip()
    username = (data.get("username") or "").strip()
    try:
        uid = int(data.get("uid") or 0)
    except (TypeError, ValueError):
        uid = 0
    if not channel or not username or not uid:
        return jsonify({"error": "bad params"}), 400
    room = VOICE_ROOMS.setdefault(channel, {})
    _voice_prune(room)
    old = room.get(uid) or {}
    ident = old.get("identity", "")
    if not ident:
        try:
            conn = _conn()
            try:
                row = conn.execute("SELECT identity FROM users WHERE username=?",
                                   (username,)).fetchone()
            finally:
                conn.close()
            ident = (row["identity"] if row else "") or ""
        except Exception:                          # noqa: BLE001
            ident = ""
    room[uid] = {
        "name": username,
        "avatar": old.get("avatar") or _avatar_of(username),
        "identity": ident,
        "ts": time.time(),
    }
    return jsonify({"ok": True, "users": len(room)})


@app.route("/api/voice/room")
def voice_room():
    """语音房花名册:uid/用户名/看板头像 URL(供 APP 显示谁在说话+圆形头像)。"""
    channel = (request.args.get("channel") or "").strip()
    room = VOICE_ROOMS.get(channel, {})
    _voice_prune(room)
    users = [{"uid": u, "username": v["name"], "avatar_url": v["avatar"],
              "identity": v.get("identity", "")}
             for u, v in sorted(room.items())]
    return jsonify({"channel": channel, "users": users})


PC_DIR = os.path.join(ROOT, "pc", "dist")


@app.route("/api/pc/manifest")
def pc_manifest():
    """PC 客户端更新清单(公开):pc/dist/version.json 由 pc/tools/build.sh 生成。"""
    try:
        with open(os.path.join(PC_DIR, "version.json"), encoding="utf-8") as f:
            return jsonify(json.load(f))
    except (OSError, json.JSONDecodeError):
        return jsonify({"error": "no pc release"}), 404


@app.route("/api/pc/download")
def pc_download():
    """PC 更新包:按清单 file 字段下发对应 zip。"""
    try:
        with open(os.path.join(PC_DIR, "version.json"), encoding="utf-8") as f:
            fname = json.load(f).get("file", "")
        if not fname or "/" in fname or ".." in fname:
            return jsonify({"error": "bad manifest"}), 500
        return send_from_directory(PC_DIR, fname, as_attachment=True,
                                   download_name=fname)
    except (OSError, json.JSONDecodeError):
        return jsonify({"error": "no pc release"}), 404


@app.route("/api/voice/token")
def voice_token():
    """YGEPN 桌内语音入房 token(公开):App Certificate 只存服务端,客户端拿短时 token。"""
    cfg = _voice_conf()
    app_id, cert = cfg.get("AGORA_APP_ID", ""), cfg.get("AGORA_APP_CERTIFICATE", "")
    if not app_id or not cert:
        return jsonify({"error": "voice not configured"}), 503
    channel = (request.args.get("channel") or "").strip()
    if not channel or len(channel) > 64:
        return jsonify({"error": "invalid channel"}), 400
    try:
        uid = int(request.args.get("uid") or 0)
    except ValueError:
        uid = 0
    expire = 86400
    from agora_token import build_rtc_token
    token = build_rtc_token(app_id, cert, channel, uid=uid, expire=expire)
    if not token:
        return jsonify({"error": "token build failed"}), 500
    return jsonify({"token": token, "channel": channel, "uid": uid,
                    "expire": expire})


@app.route("/ext/pokernow-ext.zip")
def ext_zip():
    """按需打包 extension/ 目录,供插件内一键下载更新。"""
    import io as _io
    import zipfile
    buf = _io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for root, _dirs, files in os.walk(EXT_DIR):
            for fn in files:
                p = os.path.join(root, fn)
                z.write(p, os.path.relpath(p, EXT_DIR))
    buf.seek(0)
    log.info("extension zip built (%dB)", buf.getbuffer().nbytes)
    return send_file(buf, mimetype="application/zip",
                     download_name="pokernow-ext.zip")


@app.route("/api/trend/day")
def trend_day():
    """当日收益变化曲线:有手牌日志按逐手累计,否则按场次(会话)累计。"""
    date = request.args.get("date") or db.now_str()[:10]
    conn = _conn()
    rows = conn.execute(
        "SELECT a.identity AS identity, hp.nick AS nick, "
        "h.started_at AS ts, hp.net AS net "
        "FROM hand_players hp "
        "JOIN hands h ON h.gid = hp.gid AND h.hand_number = hp.hand_number "
        "JOIN games g ON g.gid = h.gid "
        "JOIN player_aliases a ON a.player_id = hp.player_id "
        "WHERE g.game_date = ? ORDER BY h.started_at, h.hand_number",
        (date,)).fetchall()
    if not rows:
        rows = conn.execute(
            "SELECT a.identity AS identity, l.player_nickname AS nick, "
            "l.session_start_at AS ts, l.net AS net "
            "FROM ledger_records l "
            "JOIN games g ON g.gid = l.gid "
            "JOIN player_aliases a ON a.player_id = l.player_id "
            "WHERE g.game_date = ? AND l.session_start_at != '' "
            "ORDER BY l.session_start_at", (date,)).fetchall()
    conn.close()
    per: dict[str, dict] = {}
    for r in rows:
        s = per.setdefault(r["identity"],
                           {"nick": db.display_nick(r["nick"]),
                            "cum": 0.0, "points": []})
        s["cum"] += r["net"] or 0
        hm = db.utc_to_tz8(r["ts"])[11:16] if r["ts"] else "00:00"
        s["points"].append([hm, round(s["cum"], 1)])
    out = [{"identity": k, "nick": v["nick"], "points": v["points"]}
           for k, v in per.items()]
    out.sort(key=lambda x: -(x["points"][-1][1] if x["points"] else 0))
    return jsonify(out)


@app.route("/api/trend/all")
def trend_all():
    conn = _conn()
    rows = conn.execute(
        "SELECT a.identity AS identity, l.player_nickname AS nick, "
        "g.game_date AS d, SUM(l.net) AS net "
        "FROM ledger_records l "
        "JOIN games g ON g.gid = l.gid "
        "JOIN player_aliases a ON a.player_id = l.player_id "
        "WHERE g.game_date IS NOT NULL AND g.game_date != '' "
        "GROUP BY g.game_date, a.identity ORDER BY g.game_date").fetchall()
    conn.close()
    per: dict[str, dict] = {}
    for r in rows:
        s = per.setdefault(r["identity"],
                           {"nick": db.display_nick(r["nick"]),
                            "by_date": {}})
        s["by_date"][r["d"]] = round(
            (s["by_date"].get(r["d"], 0.0) + (r["net"] or 0)), 1)
    out = []
    for ident, s in per.items():
        cum, points = 0.0, []
        for d in sorted(s["by_date"]):
            cum += s["by_date"][d]
            points.append([d, round(cum, 1)])
        out.append({"identity": ident, "nick": s["nick"], "points": points})
    out.sort(key=lambda x: -(x["points"][-1][1] if x["points"] else 0))
    return jsonify(out)


def main():
    global RETRY_MINUTES
    ap = argparse.ArgumentParser(description="PokerNow 分析服务")
    ap.add_argument("--host", default="0.0.0.0")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--proxy", default=os.environ.get("POKER_PROXY"),
                    help="抓取代理,如 http://user:pass@host:port"
                         "(亦可用环境变量 POKER_PROXY)")
    ap.add_argument("--retry-min", type=int, default=RETRY_MINUTES,
                    help="缺日志对局自动补抓的轮询间隔分钟(0=关闭)")
    ap.add_argument("--debug", action="store_true")
    args = ap.parse_args()
    RETRY_MINUTES = args.retry_min
    if args.proxy:
        fetcher.PROXY = args.proxy.strip()
    log.info("PokerNow 分析服务启动: http://%s:%s 读接口=公开 "
             "写操作=管理员登录(用户名 %s,凭证来源 %s) 代理=%s "
             "自动补抓=%s分钟 日志=%s",
             args.host, args.port, ADMIN["username"], ADMIN["source"],
             fetcher.PROXY or "无",
             RETRY_MINUTES if RETRY_MINUTES > 0 else "关闭",
             os.path.join(LOG_DIR, "service.log"))
    if RETRY_MINUTES > 0:
        threading.Thread(target=_retry_loop, daemon=True,
                         name="retry-scheduler").start()
    app.run(host=args.host, port=args.port, debug=args.debug,
            use_reloader=False, threaded=True)


if __name__ == "__main__":
    main()
