"""
Locket Gold — MITM addon cho mitmproxy
============================================================
Chặn response của RevenueCat và thay bằng payload "Gold vĩnh viễn".

Luồng thật của Locket:
  App  ->  POST https://api.revenuecat.com/v1/receipts
  App  ->  GET  https://api.revenuecat.com/v1/subscribers/<app_user_id>
  Server trả về JSON chứa subscriber.entitlements + subscriber.subscriptions
  App đọc 2 field này để bật Gold.

Addon này:
  1. Bỏ header ETag/If-None-Match  -> ép server trả 200 kèm body (không 304)
  2. Lấy bảng product_entitlement_mapping (dùng đúng Authorization của app)
  3. Dựng payload giả: mọi entitlement đều PURCHASED, expires_date = năm 9692
  4. Ngày đăng ký / ngày mua lấy theo cấu hình của từng user (profile web)
============================================================
"""

import json
import os
import re
import time
import uuid
import threading

import requests
from mitmproxy import ctx, http

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.path.join(HERE, "config.json")

TARGET_HOST = "api.revenuecat.com"
TARGET_PATH = re.compile(r"/v1/(receipts|subscribers/[^/]+)/?$")

NS_UUID = uuid.UUID("6f1f8f1e-6d8f-4f1e-9a1a-6c6b6d6f1e11")


def load_config() -> dict:
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def date_to_iso(d: str) -> str:
    """'2022-03-01' -> '2022-03-01T01:01:01Z'"""
    if re.match(r"^\d{4}-\d{2}-\d{2}$", d or ""):
        return f"{d}T01:01:01Z"
    return "2022-03-01T01:01:01Z"


def iso_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


class LocketGold:
    def __init__(self):
        self.cfg = load_config()
        self.mapping_cache = {}       # auth token -> (ts, mapping)
        self.ip_cache = {}            # ip -> (ts, user dict | None)
        self.lock = threading.Lock()

    # ---------------------------------------------------------------- utils
    def running(self):
        ctx.log.info(
            "locket-gold addon loaded | sinkhole=%s | api=%s"
            % (TARGET_HOST, self.cfg.get("api_base", "?"))
        )

    def _is_target(self, flow: http.HTTPFlow) -> bool:
        # Ở chế độ reverse (Windows) mitmproxy ghi đè Host = upstream,
        # nên chỉ khớp theo path. Cờ accept_any_host bật trong config.json.
        if self.cfg.get("accept_any_host"):
            return bool(TARGET_PATH.search(flow.request.path))
        host = flow.request.pretty_host.lower()
        return host == TARGET_HOST and bool(TARGET_PATH.search(flow.request.path))

    # ---------------------------------------------------------- user lookup
    def _resolve_user(self, ip: str):
        """Hỏi Worker xem IP này đang dùng token/profile nào."""
        now = time.time()
        ttl = self.cfg.get("client_cache_ttl", 60)
        with self.lock:
            hit = self.ip_cache.get(ip)
            if hit and now - hit[0] < ttl:
                return hit[1]

        user = None
        api = self.cfg.get("api_base", "").rstrip("/")
        secret = self.cfg.get("proxy_secret", "")
        if api and secret:
            try:
                r = requests.get(
                    f"{api}/api/ua",
                    params={"ip": ip},
                    headers={"x-auth": secret},
                    timeout=5,
                )
                if r.status_code == 200:
                    user = r.json()
            except Exception as e:
                ctx.log.debug("locket-gold resolve %s error: %s" % (ip, e))

        with self.lock:
            self.ip_cache[ip] = (now, user)
        return user

    # ------------------------------------------------------ entitlement map
    def _fetch_mapping(self, auth_header: str, ua: str):
        now = time.time()
        ttl = self.cfg.get("mapping_cache_ttl", 1800)
        with self.lock:
            hit = self.mapping_cache.get(auth_header)
            if hit and now - hit[0] < ttl:
                return hit[1]

        mapping = {}
        try:
            r = requests.get(
                "https://api.revenuecat.com/v1/product_entitlement_mapping",
                headers={
                    "Authorization": auth_header,
                    "X-Platform": "iOS",
                    "User-Agent": ua or "Locket/1.0 CFNetwork/1408 Darwin/22.5.0",
                    "Accept": "application/json",
                },
                timeout=10,
            )
            if r.status_code == 200:
                mapping = r.json().get("product_entitlement_mapping", {}) or {}
        except Exception as e:
            ctx.log.warn("locket-gold cannot fetch entitlement mapping: %s" % (e,))

        if not mapping:
            mapping = self.cfg.get("fallback_mapping", {}) or {}

        with self.lock:
            self.mapping_cache[auth_header] = (now, mapping)
        return mapping

    # ------------------------------------------------------------- payload
    def _build_payload(self, mapping, purchase_iso, expires_iso, app_user_id, version):
        ent_out, sub_out = {}, {}

        for _ent_id, info in mapping.items():
            product = info.get("product_identifier")
            for ent in info.get("entitlements", []) or []:
                ent_out[ent] = {
                    "purchase_date": purchase_iso,
                    "original_purchase_date": purchase_iso,
                    "expires_date": expires_iso,
                    "is_sandbox": False,
                    "ownership_type": "PURCHASED",
                    "store": "app_store",
                    "product_identifier": product,
                }
                if product:
                    sub_out[product] = {
                        "expires_date": expires_iso,
                        "original_purchase_date": purchase_iso,
                        "purchase_date": purchase_iso,
                        "is_sandbox": False,
                        "ownership_type": "PURCHASED",
                        "store": "app_store",
                    }

        return {
            "request_date_ms": int(time.time() * 1000),
            "request_date": iso_now(),
            "subscriber": {
                "entitlement": {},
                "entitlements": ent_out,
                "subscriptions": sub_out,
                "other_purchases": {},
                "non_subscriptions": {},
                "first_seen": purchase_iso,
                "last_seen": iso_now(),
                "original_purchase_date": purchase_iso,
                "original_application_version": version,
                "original_app_user_id": app_user_id,
                "management_url": None,
            },
        }

    @staticmethod
    def _app_user_id(flow: http.HTTPFlow) -> str:
        m = re.search(r"/subscribers/([^/?]+)", flow.request.path)
        if m:
            return m.group(1)
        try:
            if flow.request.raw_content:
                body = json.loads(flow.request.get_text() or "{}")
                for key in ("app_user_id", "appUserId", "fetch_token"):
                    if body.get(key):
                        return str(body[key])
        except Exception:
            pass
        return ""

    # -------------------------------------------------------------- hooks
    def request(self, flow: http.HTTPFlow):
        if not self._is_target(flow):
            return
        # Ép server trả body thật thay vì 304 Not Modified
        for h in ("X-RevenueCat-ETag", "If-None-Match", "if-none-match", "x-revenuecat-etag"):
            if h in flow.request.headers:
                del flow.request.headers[h]

    def response(self, flow: http.HTTPFlow):
        if not self._is_target(flow):
            return

        client_ip = "0.0.0.0"
        try:
            client_ip = flow.client_conn.peername[0]
        except Exception:
            pass

        user = self._resolve_user(client_ip) or {}
        default = self.cfg.get("default", {})

        # Ngày đăng ký tuỳ chỉnh: ưu tiên profile của user, fallback config chung
        purchase_iso = date_to_iso(user.get("date") or default.get("date", "2022-03-01"))
        version = str(user.get("version") or default.get("version", "9692"))
        expires_iso = default.get("expires", "9692-01-01T01:01:01Z")

        auth = flow.request.headers.get("authorization", "")
        ua = flow.request.headers.get("user-agent", "")
        mapping = self._fetch_mapping(auth, ua)

        app_user_id = self._app_user_id(flow) or str(
            uuid.uuid5(NS_UUID, client_ip)
        )

        payload = self._build_payload(
            mapping, purchase_iso, expires_iso, app_user_id, version
        )

        body = json.dumps(payload, separators=(",", ":"))
        flow.response.status_code = 200
        flow.response.set_text(body)
        flow.response.headers["content-type"] = "application/json"
        flow.response.headers["x-locket-gold"] = "1"
        for h in ("content-encoding", "etag", "X-RevenueCat-ETag", "x-revenuecat-etag"):
            if h in flow.response.headers:
                del flow.response.headers[h]

        if self.cfg.get("log_rewrites", True):
            ctx.log.info(
                "locket-gold REWRITE %s ip=%s user=%s date=%s ents=%d"
                % (
                    flow.request.path, client_ip,
                    user.get("username", "?"), purchase_iso,
                    len(payload["subscriber"]["entitlements"]),
                )
            )


addons = [LocketGold()]
