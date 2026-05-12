#!/usr/bin/env python3
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
DOWNLOAD_DIR_CONFIG = ROOT / "download_dir"
FALLBACK_DOWNLOADS = ROOT / "downloads"

DEFAULT_API_BASE = "https://api.kegeai.top/v1"
DEFAULT_UPLOAD_URL = "https://imageproxy.zhongzhuan.chat/api/upload"


def clean_download_dir(value):
    value = (value or "").strip()
    if not value or "\x00" in value:
        return ""
    return value


def configured_download_dir():
    env_dir = clean_download_dir(os.environ.get("DOWNLOAD_DIR", ""))
    if env_dir:
        return Path(env_dir)
    try:
        cfg_dir = clean_download_dir(DOWNLOAD_DIR_CONFIG.read_text(encoding="utf-8"))
    except Exception:
        cfg_dir = ""
    if cfg_dir:
        return Path(cfg_dir)
    return FALLBACK_DOWNLOADS


def downloads_dir():
    path = configured_download_dir()
    path.mkdir(parents=True, exist_ok=True)
    return path.resolve()


def normalize_base(api_base):
    api_base = (api_base or DEFAULT_API_BASE).strip().rstrip("/")
    if api_base.endswith("/v1"):
        return api_base
    return api_base + "/v1"


def headers_json(api_key):
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if api_key:
        headers["Authorization"] = "Bearer " + api_key.strip()
    return headers


def http_json(method, url, api_key="", payload=None, timeout=60):
    data = None
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method=method, headers=headers_json(api_key))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            if not body:
                return {}
            return json.loads(body)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {exc.code}: {body}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(str(exc.reason)) from exc


def guess_ext(content_type, fallback=".mp4"):
    content_type = (content_type or "").split(";")[0].strip().lower()
    return {
        "video/mp4": ".mp4",
        "video/webm": ".webm",
        "video/quicktime": ".mov",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
    }.get(content_type, fallback)


def parse_json_body(handler):
    length = int(handler.headers.get("Content-Length", "0") or "0")
    raw = handler.rfile.read(length)
    if not raw:
        return {}
    return json.loads(raw.decode("utf-8"))


def parse_multipart_upload(handler):
    content_type = handler.headers.get("Content-Type", "")
    match = re.search(r"boundary=(.+)", content_type)
    if not match:
        raise RuntimeError("缺少 multipart boundary")
    boundary = match.group(1).strip().strip('"').encode("utf-8")
    length = int(handler.headers.get("Content-Length", "0") or "0")
    body = handler.rfile.read(length)
    marker = b"--" + boundary
    fields = {}
    files = []

    for part in body.split(marker):
        part = part.strip(b"\r\n")
        if not part or part == b"--":
            continue
        if b"\r\n\r\n" not in part:
            continue
        raw_headers, data = part.split(b"\r\n\r\n", 1)
        data = data.rstrip(b"\r\n")
        header_text = raw_headers.decode("utf-8", errors="replace")
        name_match = re.search(r'name="([^"]+)"', header_text)
        if not name_match:
            continue
        name = name_match.group(1)
        filename_match = re.search(r'filename="([^"]*)"', header_text)
        type_match = re.search(r"Content-Type:\s*([^\r\n]+)", header_text, re.I)
        if filename_match:
            files.append({
                "name": name,
                "filename": filename_match.group(1) or "image",
                "content_type": type_match.group(1).strip() if type_match else "application/octet-stream",
                "data": data,
            })
        else:
            fields[name] = data.decode("utf-8", errors="replace")

    return fields, files


def upload_to_image_host(file_item, upload_url):
    boundary = "----GrokVideoLocalBoundary%s" % int(time.time() * 1000)
    filename = file_item["filename"] or "image.jpg"
    content_type = file_item["content_type"] or "application/octet-stream"
    body = bytearray()
    body.extend(f"--{boundary}\r\n".encode())
    body.extend(
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'.encode()
    )
    body.extend(f"Content-Type: {content_type}\r\n\r\n".encode())
    body.extend(file_item["data"])
    body.extend(f"\r\n--{boundary}--\r\n".encode())

    req = urllib.request.Request(
        upload_url,
        data=bytes(body),
        method="POST",
        headers={
            "Accept": "application/json",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"上传失败 HTTP {exc.code}: {body}") from exc
    except Exception as exc:
        raise RuntimeError(f"上传失败: {exc}") from exc

    url = data.get("url") or data.get("data", {}).get("url")
    if not url:
        raise RuntimeError("上传响应里没有 url 字段: " + json.dumps(data, ensure_ascii=False))
    return data


class Handler(BaseHTTPRequestHandler):
    server_version = "GrokVideoLocal/1.0"

    def log_message(self, fmt, *args):
        text = fmt % args
        text = re.sub(r"(api_key=)[^&\s]+", r"\1[REDACTED]", text)
        text = re.sub(r"(Authorization:\s*Bearer\s+)[^\s]+", r"\1[REDACTED]", text, flags=re.I)
        print("[%s] %s" % (self.log_date_time_string(), text))

    def send_json(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def send_file(self, path, content_type):
        data = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_HEAD(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            path = ROOT / "index.html"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(path.stat().st_size))
            self.end_headers()
            return
        self.send_response(404)
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            return self.send_file(ROOT / "index.html", "text/html; charset=utf-8")
        if parsed.path == "/api/query":
            params = urllib.parse.parse_qs(parsed.query)
            api_key = params.get("api_key", [""])[0]
            api_base = normalize_base(params.get("api_base", [DEFAULT_API_BASE])[0])
            task_id = params.get("id", [""])[0]
            if not task_id:
                return self.send_json({"ok": False, "error": "缺少任务ID"}, 400)
            try:
                url = api_base + "/video/query?" + urllib.parse.urlencode({"id": task_id})
                return self.send_json({"ok": True, "data": http_json("GET", url, api_key)})
            except Exception as exc:
                return self.send_json({"ok": False, "error": str(exc)}, 500)
        if parsed.path.startswith("/downloads/"):
            name = Path(urllib.parse.unquote(parsed.path)).name
            target = downloads_dir() / name
            if target.exists():
                return self.send_file(target, "video/mp4")
        if parsed.path == "/api/storage":
            try:
                path = downloads_dir()
                stat = os.statvfs(str(path))
                free = stat.f_bavail * stat.f_frsize
                total = stat.f_blocks * stat.f_frsize
                return self.send_json({
                    "ok": True,
                    "download_dir": str(path),
                    "free_bytes": free,
                    "total_bytes": total,
                })
            except Exception as exc:
                return self.send_json({"ok": False, "error": str(exc)}, 500)
        return self.send_json({"ok": False, "error": "Not found"}, 404)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/upload":
            try:
                fields, files = parse_multipart_upload(self)
                upload_url = fields.get("upload_url") or DEFAULT_UPLOAD_URL
                if not files:
                    return self.send_json({"ok": False, "error": "没有收到图片文件"}, 400)
                results = [upload_to_image_host(item, upload_url) for item in files]
                urls = [(item.get("url") or item.get("data", {}).get("url")) for item in results]
                return self.send_json({"ok": True, "urls": urls, "raw": results})
            except Exception as exc:
                return self.send_json({"ok": False, "error": str(exc)}, 500)

        if parsed.path == "/api/create":
            try:
                data = parse_json_body(self)
                api_key = (data.get("api_key") or "").strip()
                api_base = normalize_base(data.get("api_base") or DEFAULT_API_BASE)
                payload = {
                    "model": data.get("model") or "grok-video-3",
                    "prompt": data.get("prompt") or "",
                    "aspect_ratio": data.get("aspect_ratio") or "3:2",
                    "size": data.get("size") or "1080P",
                    "images": data.get("images") or [],
                }
                duration = data.get("duration")
                if duration not in (None, ""):
                    try:
                        duration = int(duration)
                    except Exception:
                        pass
                    payload["duration"] = duration
                    payload["seconds"] = str(duration)
                resolution = data.get("resolution") or data.get("size")
                if resolution:
                    payload["resolution"] = resolution
                if data.get("extra") and isinstance(data["extra"], dict):
                    payload.update(data["extra"])
                if not api_key:
                    return self.send_json({"ok": False, "error": "缺少 API 密钥"}, 400)
                if not payload["prompt"].strip():
                    return self.send_json({"ok": False, "error": "缺少提示词"}, 400)
                result = http_json("POST", api_base + "/video/create", api_key, payload)
                return self.send_json({"ok": True, "payload": payload, "data": result})
            except Exception as exc:
                return self.send_json({"ok": False, "error": str(exc)}, 500)

        if parsed.path == "/api/query":
            try:
                data = parse_json_body(self)
                api_key = data.get("api_key") or ""
                api_base = normalize_base(data.get("api_base") or DEFAULT_API_BASE)
                task_id = data.get("id") or data.get("task_id") or ""
                if not task_id:
                    return self.send_json({"ok": False, "error": "缺少任务ID"}, 400)
                url = api_base + "/video/query?" + urllib.parse.urlencode({"id": task_id})
                return self.send_json({"ok": True, "data": http_json("GET", url, api_key)})
            except Exception as exc:
                return self.send_json({"ok": False, "error": str(exc)}, 500)

        if parsed.path == "/api/download":
            try:
                data = parse_json_body(self)
                video_url = (data.get("video_url") or "").strip()
                task_id = re.sub(r"[^a-zA-Z0-9_.-]+", "_", data.get("task_id") or "video")
                if not video_url:
                    return self.send_json({"ok": False, "error": "缺少视频URL"}, 400)
                req = urllib.request.Request(video_url, headers={"User-Agent": self.server_version})
                with urllib.request.urlopen(req, timeout=180) as resp:
                    content_type = resp.headers.get("Content-Type", "video/mp4")
                    ext = guess_ext(content_type)
                    target = downloads_dir() / f"{task_id}{ext}"
                    target.write_bytes(resp.read())
                return self.send_json({
                    "ok": True,
                    "path": str(target),
                    "local_url": "/downloads/" + target.name,
                })
            except Exception as exc:
                return self.send_json({"ok": False, "error": str(exc)}, 500)

        return self.send_json({"ok": False, "error": "Not found"}, 404)


def main():
    host = "127.0.0.1"
    port = int(os.environ.get("PORT", "8787"))
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"Grok Video Local: http://{host}:{port}")
    print("密钥不会保存到本地文件。关闭窗口或 Ctrl+C 可停止服务。")
    server.serve_forever()


if __name__ == "__main__":
    main()
