"""通过 Google 官方 Gemini 接口读取图像、审图和编辑部件。"""
import base64
import binascii
import io
import json
import os
import re
import time
import urllib.error
import urllib.request

from PIL import Image


class ModelError(RuntimeError):
    pass


class DrawingError(ValueError):
    """模型已响应，但本轮未得到可用插图，可在反馈后重画。"""


class ProviderRefusal(ModelError):
    """服务端明确拒绝请求，独立于美术质量判断。"""


REFUSALS = {"PROHIBITED_CONTENT", "SAFETY", "IMAGE_SAFETY", "BLOCKLIST", "IMAGE_PROHIBITED_CONTENT", "RECITATION"}


def inline_image(image, limit=1024):
    img = image.convert("RGBA")
    img.thumbnail((limit, limit), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "PNG", compress_level=3)
    return {"inlineData": {"mimeType": "image/png", "data": base64.b64encode(buf.getvalue()).decode("ascii")}}


class Gemini:
    def __init__(self, vision="gemini-3.8-flash", artist="gemini-3.1-flash-image"):
        self.vision = vision
        self.artist = artist
        self.key = next((os.environ[n] for n in ("GEMINI_API_KEY", "GOOGLE_API_KEY", "gemini_aoxing_API_KEY")
                         if os.environ.get(n)), None)
        if not all(re.fullmatch(r"[a-zA-Z0-9.-]+", m) for m in (vision, artist)):
            raise ValueError("模型名称只应包含模型代号")

    def request(self, model, parts, config):
        if not self.key:
            raise ModelError("请先在本机设置 GEMINI_API_KEY 环境变量")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        body = json.dumps({"contents": [{"role": "user", "parts": parts}], "generationConfig": config}).encode()
        req = urllib.request.Request(url, body, {"x-goog-api-key": self.key, "Content-Type": "application/json"})
        for retry in range(2):
            try:
                with urllib.request.urlopen(req, timeout=180) as response:
                    raw = json.load(response)
                return raw
            except urllib.error.HTTPError as error:
                try:
                    detail = json.loads(error.read()).get("error", {})
                except (UnicodeError, ValueError):
                    detail = {}
                message = str(detail.get("message", ""))[:420].replace(self.key, "[已隐藏]")
                if error.code in (429, 502, 503) and retry == 0 and "limit: 0" not in message.lower():
                    time.sleep(8)
                    continue
                raise ModelError(f"Google {model} HTTP {error.code} {message}") from None
            except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
                raise ModelError(f"连接 Google {model} 失败：{error}") from None

    def see(self, prompt, images):
        payload = [inline_image(im) for im in images] + [{"text": prompt}]
        config = {"responseMimeType": "application/json", "maxOutputTokens": 12288, "temperature": .2}
        if self.vision.startswith("gemini-3"):
            config["thinkingConfig"] = {"thinkingLevel": "LOW"}
        raw = self.request(self.vision, payload, config)
        candidate = next(iter(raw.get("candidates", [])), {})
        reason = candidate.get("finishReason") or raw.get("promptFeedback", {}).get("blockReason")
        if reason in REFUSALS:
            raise ProviderRefusal("看图服务拒绝本次请求：" + str(reason))
        text = "".join(p.get("text", "") for p in candidate.get("content", {}).get("parts", []) if not p.get("thought"))
        try:
            fenced = re.fullmatch(r"\s*```(?:json)?\s*(.*?)\s*```\s*", text, re.DOTALL | re.IGNORECASE)
            data = json.loads(fenced.group(1) if fenced else text)
            if not isinstance(data, dict):
                raise ValueError
            return data
        except ValueError:
            raise ValueError("看图模型未返回完整 JSON，结束原因 " + str(candidate.get("finishReason", "无候选"))) from None

    def draw(self, prompt, images):
        payload = [inline_image(im) for im in images] + [{"text": prompt}]
        config = {"responseModalities": ["TEXT", "IMAGE"], "imageConfig": {"aspectRatio": "1:1"}}
        raw = self.request(self.artist, payload, config)
        candidate = next(iter(raw.get("candidates", [])), {})
        for part in reversed(candidate.get("content", {}).get("parts", [])):
            inline = part.get("inlineData", {})
            if not part.get("thought") and inline.get("mimeType", "").startswith("image/") and inline.get("data"):
                try:
                    with Image.open(io.BytesIO(base64.b64decode(inline["data"], validate=True))) as img:
                        return img.convert("RGBA")
                except (OSError, binascii.Error) as error:
                    raise DrawingError("收到的候选图无法解码，请重新生成") from error
        reason = candidate.get("finishReason") or raw.get("promptFeedback", {}).get("blockReason") or "无图像"
        if reason in REFUSALS:
            raise ProviderRefusal("图像服务拒绝本部件请求：" + str(reason))
        raise DrawingError("绘图模型未返回部件图片，结束原因 " + str(reason))
