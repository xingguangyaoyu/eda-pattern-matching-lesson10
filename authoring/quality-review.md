# 验收记录 · pattern-matching-lesson10（r1 / v30 · 2026-12-20）

## 一、三条机器命令

- `authoring/model-check.py`：**通过**（`MODEL_CHECK_OK`，`jsParity: "0-DELTA"`）：
  - 模板 `P` 与新实验模板 `H` 在 D4 下各自均具 **8 个互异朝向**；
  - 讲解伪装 `D`：同面积 `8`/同框 `4×4`，`XOR=4, IoU=0.60`；近似 `F`：`XOR=2, IoU=0.778`；
  - 实验 `C1–C6`：`C1/C2/C6` 精确（`IoU=1.00`）、`C5` 近似（`IoU=0.778`）、`C3` 碰撞拒收（`IoU=0.60`）、`C4` 粗筛淘汰（`area=6`）。
- `check_narrated_lesson.py`：**通过**（`487` 项检查，`0` 失败，`status: consistent`）
- `qa_lesson.mjs`（`evidence/r1/qa-report.json`）：**通过**（`18` 项检查，`0` 失败；全屏 `1219×813`, `aspect=1.499`；390px 窄屏 `overflowX=0`, `capFont=12`；零控制台错误/4xx）

## 二、人眼复核与端到端实测

- 已逐张查看 `pm-hero-d4.png`、`pm-01` 至 `pm-07`、`pm-lab-aligned.png`、`pm-lab-passed.png`、`pm-en-lab.png`。
- **端到端实验 Walkthrough**（`inspect_pm10.mjs`）：错点 `C4`（提示面积 6 淘汰）→ 选中 5 个粗筛通过项解锁第 2 步 → 旋转/镜像对齐 `C2`（`XOR=0, IoU=1.000`）与 `C5`（`XOR=2, IoU=0.778`）解锁第 3 步 → 全 6 项判决提交通过。
- **双语验证**：`pm-en-lab.png` 中页头、缩略图、按钮、步骤、反馈全部英文。
- **已修两处细节**（升 `?v=2`）：第 1 幕 `why` 叠加过渡加快底图淡出避免标题短暂重影；第 6 幕 `scan` 漏斗总结条补齐中文显示。

## 三、未验证项（如实记录）

- 主观听感（含第 4 幕检查点 6 段语音反馈 `media/reax/hash-o{0,1,2}-{zh,en}.m4a`）及真机触屏尚未人工耳听/实测。
- 以上 `?v=2` 两处小改已落盘，尚未再次重截重跑 `qa_lesson.mjs`。
