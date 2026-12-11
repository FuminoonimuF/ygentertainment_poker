# -*- coding: utf-8 -*-
"""Agora Token007(AccessToken2)生成器。

移植自官方 agora-token(Node)实现的 AccessToken2/RtcTokenBuilder2,
字节级对应:little-endian 打包 + HMAC-SHA256 + zlib + base64,前缀 "007"。
仅用于服务端为 YGEPN 壳签发入房 token(App Certificate 不下放到客户端)。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import random
import re
import struct
import time
import zlib

VERSION = "007"
_UUID_RE = re.compile(r"^[0-9a-fA-F]{32}$")


def _hmac(key: bytes, msg: bytes) -> bytes:
    return hmac.new(key, msg, hashlib.sha256).digest()


def _u16(v: int) -> bytes:
    return struct.pack("<H", v & 0xFFFF)


def _u32(v: int) -> bytes:
    return struct.pack("<I", v & 0xFFFFFFFF)


def _bytes(b: bytes) -> bytes:
    return _u16(len(b)) + b


def _str(s: str) -> bytes:
    return _bytes(s.encode("utf-8"))


class ServiceRtc:
    """RTC 服务载荷:频道 + uid + 权限过期时间。"""

    TYPE = 1
    PRIVILEGE_JOIN_CHANNEL = 1
    PRIVILEGE_PUBLISH_AUDIO_STREAM = 2

    def __init__(self, channel_name: str = "", uid: int = 0):
        self.channel_name = channel_name or ""
        self.uid = "" if uid in (0, None, "0") else str(uid)
        self.privileges: dict[int, int] = {}

    def add_privilege(self, privilege: int, expire_ts: int):
        self.privileges[privilege] = int(expire_ts)

    def pack(self) -> bytes:
        out = _u16(self.TYPE)
        out += _u16(len(self.privileges))
        for key in sorted(self.privileges):          # JS 数字键升序遍历
            out += _u16(key) + _u32(self.privileges[key])
        out += _str(self.channel_name) + _str(self.uid)
        return out


class AccessToken2:
    def __init__(self, app_id: str, app_certificate: str,
                 expire: int = 86400, issue_ts: int | None = None,
                 salt: int | None = None):
        self.app_id = app_id
        self.app_certificate = app_certificate
        self.issue_ts = int(issue_ts if issue_ts is not None else time.time())
        self.expire = int(expire)
        self.salt = int(salt if salt is not None else random.randint(1, 99999999))
        self.services: list[ServiceRtc] = []

    def add_service(self, service: ServiceRtc):
        self.services.append(service)

    def _signing(self) -> bytes:
        signing = _hmac(_u32(self.issue_ts), self.app_certificate.encode("utf-8"))
        return _hmac(_u32(self.salt), signing)

    def build(self) -> str:
        if not _UUID_RE.match(self.app_id or "") or \
                not _UUID_RE.match(self.app_certificate or "") or not self.services:
            return ""
        signing = self._signing()
        info = (_str(self.app_id) + _u32(self.issue_ts) + _u32(self.expire)
                + _u32(self.salt) + _u16(len(self.services)))
        for svc in sorted(self.services, key=lambda s: s.TYPE):
            info += svc.pack()
        signature = _hmac(signing, info)
        content = _bytes(signature) + info
        return VERSION + base64.b64encode(zlib.compress(content)).decode("ascii")


def build_rtc_token(app_id: str, app_certificate: str, channel_name: str,
                    uid: int = 0, expire: int = 86400) -> str:
    """等价官方 RtcTokenBuilder2.buildTokenWithUid(仅音频权限也走 JOIN_CHANNEL)。"""
    token = AccessToken2(app_id, app_certificate, expire=expire)
    svc = ServiceRtc(channel_name, uid)
    svc.add_privilege(ServiceRtc.PRIVILEGE_JOIN_CHANNEL, token.issue_ts + expire)
    svc.add_privilege(ServiceRtc.PRIVILEGE_PUBLISH_AUDIO_STREAM,
                      token.issue_ts + expire)
    token.add_service(svc)
    return token.build()
