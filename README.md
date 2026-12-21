# Pattern Matching · 第 10 课（版图热点匹配与 D4 规范签名）

按 `course-lesson-pack`（v30 克制精良版）构建。

## 实测数据

- **中文音轨**：`media/zh.m4a`，`208.67s`（7 幕，22 句口播）
- **英文音轨**：`media/en.m4a`，`211.09s`（7 幕，22 句口播）
- **逐词高亮与双语字幕**：复用 `WordBoundary` 导出 `js/words-{zh,en}.mjs`，字幕支持 `中文 / English / 双语 / 关闭`
- **逐选项短语音反馈**：第 4 幕检查点 3 个选项均带中英语音（`media/reax/hash-o{0,1,2}-{zh,en}.m4a`）
- **交互**：第 5 幕「试一试」拖动容差 `τ`（`0.50..1.00`）；独立 3 步实验（全新钩形模板 `H` + 6 个候选 `C1–C6`，亲手旋转/镜像对齐 `XOR`/`IoU`）；6 题双语自测（含 `回看 mm:ss` 跳转）

## 本地预览

```powershell
python -X utf8 serve.py 8810
```

打开 `http://127.0.0.1:8810/index.html`。
