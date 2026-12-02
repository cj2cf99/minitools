"""验证退回、续跑和细切门槛；图像与模型回应均为固定测试数据。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw

import auto_cut as app
from gemini_art import ModelError


def spec(id_, kind, box, front=None, children=None):
    return {"id": id_, "label": id_, "visibility": kind, "box": box, "appearance": "测试衣片",
            "positive": [] if kind == "unseen" else [[500, 500]], "negative": [],
            "occluded_by": front or [], "children": children or []}


class BoxSegmenter:
    def cut(self, image, prompt):
        x1, y1, x2, y2 = prompt["box"]
        w, h = image.size
        mask = np.zeros((h, w), dtype=bool)
        mask[round(y1*h):round(y2*h), round(x1*w):round(x2*w)] = True
        return mask


class RecordedModel:
    vision, artist = "test-vision", "test-image"

    def __init__(self):
        self.calls = []
        self.plan = {"parts": [spec("body", "unseen", [240, 240, 760, 760], ["coat"], ["中心"]),
                               spec("coat", "visible", [100, 100, 900, 900])]}

    def see(self, prompt, images):
        if prompt.startswith("复查这张角色原画"):
            return {"additional": [], "reason": "测试前后组件都在计划内"}
        if prompt.startswith(app.PLAN_PROMPT):
            self.calls.append("plan")
            return {"character_type": "other", **self.plan}
        if "现在只定位" in prompt:
            self.calls.append("fine")
            return {"children": [{"index": 0, "id": "centre", "box": [350, 350, 650, 650],
                                  "positive": [[500, 500]], "negative": []}]}
        raise AssertionError(prompt[:60])

    def draw(self, prompt, images):
        self.calls.append(("draw", prompt, len(images)))
        im = Image.new("RGBA", (96, 96))
        ImageDraw.Draw(im).ellipse((16, 16, 80, 80), fill=(145, 118, 97, 255))
        return im


def verdict(ok):
    return {"pass": ok, "fix": "accept" if ok else "redraw",
            "reason": "轮廓符合" if ok else "边缘外凸", "feedback": "" if ok else "收回左侧突起"}


class Gates(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.input = self.base / "new.png"
        im = Image.new("RGB", (100, 100), "white")
        ImageDraw.Draw(im).rectangle((10, 10, 89, 89), fill="teal")
        im.save(self.input)
        self.out = self.base / "run"
        self.model = RecordedModel()

    def run_art(self, limit):
        return app.run(self.input, self.out, self.model, Path("."), limit, segmenter=BoxSegmenter())[1]

    def test_display_group_survives_export_and_accepts_older_plans(self):
        part = spec("clasp", "visible", [100, 100, 900, 900])
        plan = {"character_type": "other", "parts": [part]}
        app.validate_plan(plan, (100, 100), require_type=True)
        part["display_group"] = "ornament"
        app.validate_plan(plan, (100, 100), require_type=True)
        self.out.mkdir()
        manifest = app.update_manifest(self.out, {"size": [100, 100], "parts": {}}, [part])
        self.assertEqual(manifest["parts"][0]["display_group"], "ornament")
        part["display_group"] = "unknown"
        with self.assertRaisesRegex(ValueError, "display_group"):
            app.validate_plan(plan, (100, 100), require_type=True)

    def test_humanoid_needs_independent_limbs_hands_and_feet(self):
        parts = [dict(spec(role, "visible", [10, 10, 990, 990]), body_role=role) for role in app.HUMANOID_ROLES]
        parts[0]["face_layout"] = "standard"
        plan = {"character_type": "humanoid", "parts": parts}
        app.validate_plan(plan, (100, 100), require_type=True)
        missing = dict(plan, parts=parts[:-1])
        with self.assertRaisesRegex(ValueError, "foot-right"):
            app.validate_plan(missing, (100, 100))
        rule = {"role":"foot-right", "state":"outside_frame", "reason":"脚踝以下在画外"}
        app.validate_plan(dict(missing, anatomy_exceptions=[rule]), (100, 100))
        for invalid in [dict(rule,state="occluded"),dict(rule,reason="")]:
            with self.assertRaises(ValueError):
                app.validate_anatomy(dict(missing, anatomy_exceptions=[invalid]))
        with self.assertRaisesRegex(ValueError, "重复"):
            app.validate_anatomy(dict(plan, anatomy_exceptions=[rule]))
        app.validate_anatomy({"character_type":"other", "parts":[]})
        with self.assertRaises(ValueError):
            app.validate_anatomy({"parts":parts}, require_type=True)

    def test_template_face_hand_and_base_wear_for_new_humanoid(self):
        parts = {role: dict(spec(role, "visible", [10, 10, 990, 990]), body_role=role) for role in app.HUMANOID_ROLES}
        plan = {"character_type": "humanoid", "parts": list(parts.values())}
        app.validate_plan(plan, (100, 100))  # 历史计划按原决定续跑。
        self.assertEqual(parts["head"]["children"], [])
        parts["head"].update(face_layout="standard", children=["右耳", "左耳"])
        parts["hand-right"]["children"] = ["拇指"]
        app.validate_plan(plan, (100, 100), require_type=True)
        self.assertEqual(parts["head"]["children"], [*app.FACE_CHANNELS, "右耳", "左耳"])
        self.assertEqual(parts["hand-right"]["children"], [])
        self.assertEqual(parts["hand-right"]["appearance_slot"], "hand-right")
        self.assertEqual(parts["torso"]["base_wear"], "top")
        self.assertEqual(parts["shin-left"]["base_wear"], "bottom")
        self.assertEqual(app.completion_appearance(parts["torso"]), "测试衣片")
        self.assertIn("#f7ecd7", app.completion_appearance(dict(parts["torso"],visibility="partial")))
        self.assertIn("#f0e1c6", app.completion_appearance(dict(parts["shin-left"],visibility="unseen")))
        face = {"body_role": "head", "children": ["点眼"], "face_layout":"adapted", "face_reason":"原画使用点眼"}
        shell = {"body_role":"torso"}
        app.apply_layer_defaults({"character_type":"humanoid", "body_surface":"integral", "parts":[face,shell]})
        self.assertEqual(face["children"], ["点眼"])
        self.assertNotIn("base_wear", shell)

    def test_reject_resume_accept_then_split(self):
        with patch.object(app, "review", side_effect=[verdict(True), verdict(False)]):
            self.assertFalse(self.run_art(1)["finished"])
        self.assertFalse((self.out / "parts/body/complete.png").exists())
        self.assertFalse((self.out / "parts/body/children").exists())
        self.assertNotIn("fine", self.model.calls)
        with patch.object(app, "review", return_value=verdict(True)):
            self.assertTrue(self.run_art(2)["finished"])
        drawings = [x for x in self.model.calls if isinstance(x, tuple)]
        self.assertEqual([x[2] for x in drawings], [2, 3])
        self.assertIn("收回左侧突起", drawings[1][1])
        self.assertEqual(self.model.calls.count("plan"), 1)
        self.assertEqual(self.model.calls.count("fine"), 1)
        self.assertTrue((self.out / "parts/body/children/centre.png").exists())
        self.assertTrue(all((self.out / path).exists() for row in app.read_json(self.out / "layers.json")["parts"]
                            for path in row.get("children", [])))
        self.assertIsNone(Image.open(self.out / "parts/body/visible.png").getbbox())
        self.assertTrue(self.run_art(2)["finished"])
        self.assertEqual(self.model.calls.count("fine"), 1)
        Image.new("RGB", (100, 100), "gold").save(self.input)
        with self.assertRaisesRegex(ValueError, "其他图片"):
            self.run_art(3)

    def test_interrupted_judge_reuses_staged_drawing(self):
        with patch.object(app, "review", side_effect=[verdict(True), ModelError("服务暂不可用")]):
            with self.assertRaises(ModelError):
                self.run_art(1)
        self.assertTrue((self.out / "attempts/body/1/drawing.png").exists())
        self.assertFalse((self.out / "parts/body/complete.png").exists())
        with patch.object(app, "review", return_value=verdict(True)):
            self.assertTrue(self.run_art(1)["finished"])
        self.assertEqual(sum(isinstance(x, tuple) for x in self.model.calls), 1)

    def test_unusable_child_keeps_only_accepted_parent(self):
        bad_child = spec("wrong", "visible", [1, 1, 50, 50])
        bad_child["positive"] = [[30, 30]]
        with patch.object(app, "review", return_value=verdict(True)), patch.object(app, "fine_plan", return_value=[
            {"id": "wrong", "label": "空片", "segment": app.prompts_for(bad_child, (100, 100), (0, 0, 100, 100))}
        ]):
            result = self.run_art(1)
        self.assertFalse(result["finished"])
        self.assertEqual(app.read_json(self.out / "run.json")["parts"]["body"]["status"], "accepted")
        self.assertFalse((self.out / "parts/body/children/wrong.png").exists())
        with patch.object(app, "review", side_effect=AssertionError("已过审部件不应再审")):
            self.assertTrue(self.run_art(1)["finished"])

    def test_invalid_plan_detected(self):
        broken = {"parts": [spec("back", "unseen", [0, 0, 800, 800], ["front"]),
                            spec("front", "unseen", [0, 0, 800, 800], ["back"])]}
        with self.assertRaisesRegex(ValueError, "循环"):
            app.validate_plan(broken, (100, 100))
        broken["parts"][0]["id"] = "../back"
        with self.assertRaises(ValueError):
            app.validate_plan(broken, (100, 100))

    def test_waits_for_rejected_front(self):
        with patch.object(app, "review", return_value=verdict(False)):
            result = self.run_art(1)
        body = next(p for p in result["parts"] if p["id"] == "body")
        self.assertEqual((body["status"], body["attempts"]), ("waiting_front", 0))
        self.assertFalse(any(isinstance(c, tuple) for c in self.model.calls))
        self.assertFalse((self.out / "parts/body/complete.png").exists())

    def test_service_refusal_is_not_an_art_retry(self):
        with patch.object(app, "review", return_value=verdict(True)), patch.object(
                self.model, "draw", side_effect=app.ProviderRefusal("图像服务拒绝本部件请求")) as artist:
            result = self.run_art(0)
            body = next(p for p in result["parts"] if p["id"] == "body")
            self.assertEqual(body["status"], "provider_blocked")
            self.assertFalse(result["finished"])
            self.assertFalse(self.run_art(0)["finished"])
            self.assertEqual(artist.call_count, 1)

    def test_duplicate_visible_pixels_return_to_review(self):
        initial = {"parts": [spec("decor", "visible", [300, 300, 700, 700]),
                              spec("parent", "visible", [100, 100, 900, 900])]}
        self.model.plan = initial
        with patch.object(app, "review", return_value=verdict(True)):
            result = self.run_art(1)
        self.assertTrue(result["finished"])
        metrics = app.read_json(self.out / "checks.json")
        self.assertEqual(metrics["duplicate_visible_pixels"], 0)
        parent = next(p for p in result["parts"] if p["id"]=="parent")
        duplicate = Image.open(self.input).convert("RGBA").crop(parent["crop"])
        duplicate.save(self.out / parent["visible"])
        duplicate.save(self.out / parent["complete"])
        result = self.run_art(1)
        self.assertFalse(result["finished"])
        self.assertEqual(next(p for p in result["parts"] if p["id"]=="parent")["status"], "rejected")

    def test_chroma_rejects_missing_background(self):
        with self.assertRaises(app.DrawingError):
            app.key_matte(Image.new("RGBA", (50, 50), "white"), (255, 0, 255))
        img = Image.new("RGB", (80, 80), (255, 0, 255))
        ImageDraw.Draw(img).rectangle((15, 25, 50, 60), fill="navy")
        alpha = np.array(app.key_matte(img, (255, 0, 255)).getchannel("A"))
        self.assertEqual((int(alpha[0, 0]), int(alpha[30, 25])), (0, 255))

    def test_zero_limit_continues_until_verdict_passes(self):
        with patch.object(app, "review", side_effect=[verdict(True), verdict(False), verdict(True)]):
            self.assertTrue(self.run_art(0)["finished"])
        self.assertEqual(sum(isinstance(x, tuple) for x in self.model.calls), 2)

    def test_context_frame_and_transparent_source(self):
        with Image.open(self.input) as source:
            frame = source.crop((14, 4, 67, 90)).convert("RGBA")
        restored, _ = app.restore_context(frame, app.square(frame))
        np.testing.assert_array_equal(np.asarray(restored), np.asarray(frame.convert("RGB")))
        transparent = Image.new("RGBA", (6, 6), (17, 220, 17, 0))
        part = app.selected(transparent, np.ones((6, 6), dtype=bool))
        self.assertFalse(np.any(np.asarray(part)))

    def test_model_adds_fully_hidden_group(self):
        initial = {"parts": [self.model.plan["parts"][1]]}
        with patch.object(self.model, "see", return_value={"additional": [self.model.plan["parts"][0]],
                                                          "reason": "外衣内需要独立躯干"}):
            plan = app.check_hidden_groups(self.model, Image.open(self.input).convert("RGBA"), initial)
        self.assertEqual(plan["parts"][1]["visibility"], "unseen")

    def test_rejected_source_patch_is_repainted(self):
        previous = self.base / "1"
        current = self.base / "2"
        previous.mkdir()
        current.mkdir()
        review = dict(verdict(False), exclude_source=[[[200, 200], [400, 200], [400, 400], [200, 400]]])
        app.save_json(previous / "review.json", review)
        original = Image.new("RGBA", (100, 100), (92, 125, 84, 255))
        replacement = Image.new("RGBA", (100, 100), (110, 144, 102, 255))
        mask = np.zeros((100, 100), bool)
        part = spec("shell", "partial", [0, 0, 1000, 1000], ["strap"])
        view = ((0, 0, 100, 100), original, original, mask)
        with patch.object(app, "edit_in_context", return_value=(replacement, {})), patch.object(
                app, "review", return_value=verdict(True)):
            result = app.attempt_part(self.model, part, original.size, view, current, previous, mask)
        self.assertTrue(result["pass"])
        whole = Image.open(current / "composite.png")
        self.assertEqual(whole.getpixel((30, 30)), replacement.getpixel((30, 30)))
        self.assertEqual(whole.getpixel((70, 70)), original.getpixel((70, 70)))

    def test_partial_keeps_original_and_complete_hidden_geometry(self):
        original = Image.new("RGBA", (70, 70))
        ImageDraw.Draw(original).rectangle((19, 30, 51, 58), fill="teal")
        drawn = Image.new("RGBA", original.size)
        ImageDraw.Draw(drawn).rectangle((17, 11, 54, 60), fill="brown")
        front = np.zeros((70, 70), dtype=bool)
        front[8:33, 16:56] = True
        inferred, whole, metrics = app.synthesize(original, front, drawn)
        src = np.asarray(original)
        seen = src[:, :, 3] > 0
        self.assertTrue(np.array_equal(np.asarray(whole)[seen], src[seen]))
        self.assertFalse(np.any((np.asarray(inferred)[:, :, 3] > 0) & seen))
        self.assertEqual(whole.getpixel((30, 19)), drawn.getpixel((30, 19)))
        self.assertEqual(whole.getpixel((17, 59)), drawn.getpixel((17, 59)))
        self.assertGreater(metrics["uncovered_fraction"], 0)


if __name__ == "__main__":
    unittest.main()
