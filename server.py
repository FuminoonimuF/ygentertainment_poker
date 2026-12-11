#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PokerNow 微信公众号服务(精简版)
=====================================

职责只有一个:把「PokerNow 数据复盘看板」的访问方式告诉用户。
用户发送任意文本消息(含 /help)或关注公众号时,统一回复:
    看板 URL + 使用方法。

看板已移除 token:所有玩家打开链接即可直接浏览数据,无需任何凭证;
管理员在看板右上角「管理员登录」后可运行分析/抓取数据/AI 复盘。

旧版查分功能(/leged 上传 CSV、/today 今日盈亏图、/trend# K线图、
/rank 总排名)及 matplotlib/pandas 图表生成已全部移除,数据查询
请一律使用网页看板。

启动:
    python3 server.py                # 默认端口 80(微信回调要求 80/443)
    PORT=8080 python3 server.py      # 自定义端口(前置反代时)

配置(环境变量,均可选):
    WECHAT_TOKEN      消息接口签名 Token,须与微信公众平台
                      「设置与开发→基本配置→服务器配置」一致(默认 pokernow)
    POKER_UI_URL      看板对外访问地址(默认 http://101.34.67.45:8787/ui/)
"""
import hashlib
import os
import time
import xml.etree.ElementTree as ET

from flask import Flask, make_response, request

# ======================【配置】======================
WECHAT_TOKEN = os.environ.get("WECHAT_TOKEN", "pokernow")
UI_URL = os.environ.get("POKER_UI_URL",
                        "http://101.34.67.45:8787/ui/").rstrip("/") + "/"
PORT = int(os.environ.get("PORT", "80"))
# ====================================================

app = Flask(__name__)


def build_guide() -> str:
    """看板地址 + 使用方法(回复给公众号用户的正文)。"""
    return f"""📊 PokerNow 数据复盘看板

🔗 看板地址:
{UI_URL}

【使用方法】
1. 用手机或电脑浏览器打开上面的看板地址即可浏览,无需登录、无需 token;
2. 顶栏下拉框可切换对局,页面含 5 个页签:本局 / 玩家档案 / 长期趋势 / 复盘文档 / AI复盘文档;
3. 图表支持长按/悬停查看数值,右上角「导出 PNG」可保存分享;
4. 顶栏 🌙/☀️ 按钮可切换深色/浅色主题,偏好会自动记住;
5. 电脑端安装 Chrome 插件后,在 PokerNow 对局页点「📊 数据复盘」可一键直达本局看板。

【管理员】
点看板右上角「管理员登录」,登录后可运行分析、抓取数据、发起 AI 复盘;
普通玩家看不到这些操作按钮,只能浏览数据。

发送任意内容可再次查看本条消息。"""


def reply_text(to_user: str, from_user: str, content: str):
    """被动回复文本消息(公众号 XML 协议)。"""
    return make_response(
        f"""<xml>
    <ToUserName><![CDATA[{to_user}]]></ToUserName>
    <FromUserName><![CDATA[{from_user}]]></FromUserName>
    <CreateTime>{int(time.time())}</CreateTime>
    <MsgType><![CDATA[text]]></MsgType>
    <Content><![CDATA[{content}]]></Content>
</xml>""")


# ------------------------------ 微信服务器签名验证 ------------------------------
@app.route("/wechat", methods=["GET"])
def verify():
    sig = request.args.get("signature", "")
    ts = request.args.get("timestamp", "")
    nonce = request.args.get("nonce", "")
    echo = request.args.get("echostr", "")
    tmp = sorted([WECHAT_TOKEN, ts, nonce])
    if hashlib.sha1("".join(tmp).encode()).hexdigest() == sig:
        return echo
    return "fail"


# ------------------------------ 消息处理 ------------------------------
@app.route("/wechat", methods=["POST"])
def msg():
    try:
        root = ET.fromstring(request.data)
    except ET.ParseError:
        return "success"
    to_user = root.findtext("ToUserName", "")
    from_user = root.findtext("FromUserName", "")
    msg_type = root.findtext("MsgType", "")
    event = root.findtext("Event", "")

    # 文本消息(任意内容,含 /help):回复看板使用指南
    if msg_type == "text":
        return reply_text(from_user, to_user, build_guide())

    # 关注公众号:欢迎语 + 看板使用指南
    if msg_type == "event" and event.lower() == "subscribe":
        welcome = "👋 欢迎关注 PokerNow 数据助手!\n\n"
        return reply_text(from_user, to_user, welcome + build_guide())

    # 其他事件/消息类型:按协议返回 success(不回复)
    return "success"


if __name__ == "__main__":
    print(f"✅ PokerNow 公众号服务启动 (端口 {PORT})")
    print(f"   看板地址: {UI_URL}")
    print(f"   看板无需 token,玩家直接浏览;管理员在看板内登录")
    app.run(host="0.0.0.0", port=PORT, debug=False, use_reloader=False)
