# Diagram Quality Review

Diagram Quality Review is a Codex skill for reviewing technical SVG diagrams after generation. It acts as a quality gate and feedback layer: it checks hard geometry constraints, scores visual readability, and returns actionable repair instructions that can be fed back into the diagram generator.

This skill is especially useful for architecture diagrams, flowcharts, mechanism diagrams, and research or thesis defense slides where the diagram must be both semantically correct and presentation-ready.

## What It Does

- Reviews generated SVG diagrams against hard constraints such as overlap, canvas overflow, arrow routing, label collisions, and unreadable text.
- Produces structured feedback with `decision`, `hard_failures`, `soft_scores`, `findings`, `repair_plan`, and `generator_brief`.
- Provides a Node.js hard-check script for deterministic SVG and inline-HTML SVG inspection.
- Helps build an iterative loop: generate diagram, review diagram, repair diagram, repeat until accepted or split.

## Repository Layout

```text
.
├── SKILL.md
├── README.md
├── LICENSE
├── package.json
├── install.ps1
├── fixtures/
├── prompts/
├── references/
└── scripts/
```

- `SKILL.md`: Main skill instructions and review workflow.
- `references/diagram-quality-rubric.md`: Hard constraints and soft scoring rubric.
- `references/feedback-protocol.md`: Structured output protocol for generator feedback.
- `references/review-loop-template.md`: Template for generation-review-regeneration loops.
- `prompts/`: Orchestrator prompts for generic and thesis-defense workflows.
- `scripts/svg-hard-check.mjs`: Deterministic SVG hard-constraint checker.
- `scripts/audit-inline-svgs.mjs`: Batch checker for inline SVGs in HTML files.
- `fixtures/`: Small SVG examples for smoke testing.

## Requirements

- Node.js 18 or newer
- PowerShell, only if you want to use `install.ps1` on Windows

No third-party npm dependencies are required.

## Quick Start

Clone the repository and run the fixture tests:

```powershell
git clone https://github.com/<your-name>/diagram-quality-review.git
cd diagram-quality-review
npm test
```

Run the hard checker against an SVG file:

```powershell
node scripts/svg-hard-check.mjs fixtures/hard-check-good.svg --json
```

Run it against an inline SVG inside an HTML file:

```powershell
node scripts/svg-hard-check.mjs path/to/deck.html --label="System Architecture" --json
node scripts/svg-hard-check.mjs path/to/deck.html --index=4 --json
```

Batch-audit all inline SVGs in an HTML file:

```powershell
node scripts/audit-inline-svgs.mjs path/to/deck.html
```

## Installing as a Codex Skill

Copy this repository into your Codex skills directory:

```text
%USERPROFILE%\.codex\skills\diagram-quality-review
```

On Windows, you can run:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Force
```

After installation, invoke it explicitly in Codex, for example:

```text
Use the diagram-quality-review skill to review this SVG diagram. Check hard constraints, score visual quality, and return a generator_brief.
```

## Review Workflow

The intended loop is:

1. Generate an SVG diagram with your preferred diagram-generation skill or tool.
2. Run `scripts/svg-hard-check.mjs` if the SVG or HTML source is available.
3. Use this skill to produce a structured review.
4. Feed `generator_brief` back to the generator.
5. Repeat until the review returns `accept`, or switch to `split` if the diagram is too dense.

The hard checker is deliberately conservative. If it reports a hard failure, the review decision should not be `accept`.

## Output Contract

Reviews should include at least:

```json
{
  "decision": "revise",
  "hard_failures": [],
  "soft_scores": {
    "layout_balance": 18,
    "arrow_harmony": 16,
    "text_readability": 15,
    "visual_hierarchy": 12,
    "style_consistency": 13,
    "total": 74
  },
  "findings": [],
  "repair_plan": [],
  "generator_brief": {
    "preserve": [],
    "change": [],
    "avoid": []
  }
}
```

See `references/feedback-protocol.md` for the full schema and examples.

## Scope

This project focuses on technical diagram quality review. It is not meant to judge general illustration quality, poster design, photo aesthetics, or brand identity systems.

The default review style prioritizes:

- Readability over decoration
- Semantic clarity over visual density
- Presentation fit over squeezing everything into one diagram
- Concrete repair instructions over vague design critique

## License

MIT License. See `LICENSE`.

## 中文说明

# Diagram Quality Review

Diagram Quality Review 是一个用于审查技术 SVG 图的 Codex skill。它不是出图器，而是出图后的质量门禁和回授层：先检查几何硬约束，再评估可读性与版面秩序，最后输出可以回传给生成器的具体修复指令。

它适合用于架构图、流程图、机制图、论文图、答辩页技术图等场景。目标是让图不仅语义正确，而且能在汇报或投影环境中稳定读懂。

## 它能做什么

- 审查生成后的 SVG 图，检查模块重叠、画布超界、箭头穿块、标签冲突、文字过小等硬失败。
- 输出结构化审查结果，包括 `decision`、`hard_failures`、`soft_scores`、`findings`、`repair_plan` 和 `generator_brief`。
- 提供 Node.js 硬检查脚本，可审查独立 SVG 文件，也可审查 HTML 中的内联 SVG。
- 支持“生成 -> 审查 -> 回授 -> 重生”的闭环工作流。

## 目录结构

```text
.
├── SKILL.md
├── README.md
├── LICENSE
├── package.json
├── install.ps1
├── fixtures/
├── prompts/
├── references/
└── scripts/
```

- `SKILL.md`：skill 主说明，定义职责边界、输入要求、审查顺序和终止条件。
- `references/diagram-quality-rubric.md`：硬约束门禁与软审美评分标准。
- `references/feedback-protocol.md`：审查结果如何结构化回传给原生出图 skill。
- `references/review-loop-template.md`：生成与审查闭环的编排模板。
- `prompts/`：通用与答辩场景的包装 prompt。
- `scripts/svg-hard-check.mjs`：确定性的 SVG 硬约束检查脚本。
- `scripts/audit-inline-svgs.mjs`：批量审查 HTML 内联 SVG 的脚本。
- `fixtures/`：用于 smoke test 的 SVG 示例。

## 环境要求

- Node.js 18 或更高版本
- 如果在 Windows 上使用 `install.ps1`，需要 PowerShell

本项目不依赖第三方 npm 包。

## 快速开始

克隆仓库并运行测试：

```powershell
git clone https://github.com/<your-name>/diagram-quality-review.git
cd diagram-quality-review
npm test
```

检查一个 SVG 文件：

```powershell
node scripts/svg-hard-check.mjs fixtures/hard-check-good.svg --json
```

检查 HTML 中的内联 SVG：

```powershell
node scripts/svg-hard-check.mjs path/to/deck.html --label="系统总体架构图" --json
node scripts/svg-hard-check.mjs path/to/deck.html --index=4 --json
```

批量审查 HTML 中的全部内联 SVG：

```powershell
node scripts/audit-inline-svgs.mjs path/to/deck.html
```

## 安装为 Codex Skill

将本仓库复制到 Codex skills 目录：

```text
%USERPROFILE%\.codex\skills\diagram-quality-review
```

Windows 下可执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Force
```

安装后，在 Codex 中显式调用：

```text
请使用 diagram-quality-review skill 审查这张 SVG 技术图，执行硬约束检查、软审美评分，并输出 generator_brief。
```

## 推荐工作流

推荐使用以下闭环：

1. 使用你偏好的出图 skill 或工具生成 SVG。
2. 如果可以定位 SVG 或 HTML 源文件，先运行 `scripts/svg-hard-check.mjs`。
3. 使用本 skill 输出结构化审查报告。
4. 将 `generator_brief` 回传给出图器。
5. 重复迭代，直到返回 `accept`；如果信息密度过高，则返回 `split` 并拆图。

硬检查脚本会偏保守。只要脚本仍然报告硬失败，本轮审查原则上不应返回 `accept`。

## 输出协议

审查结果至少应包含：

```json
{
  "decision": "revise",
  "hard_failures": [],
  "soft_scores": {
    "layout_balance": 18,
    "arrow_harmony": 16,
    "text_readability": 15,
    "visual_hierarchy": 12,
    "style_consistency": 13,
    "total": 74
  },
  "findings": [],
  "repair_plan": [],
  "generator_brief": {
    "preserve": [],
    "change": [],
    "avoid": []
  }
}
```

完整字段定义和示例见 `references/feedback-protocol.md`。

## 适用范围

本项目聚焦技术图质量审查，不用于通用插画、海报设计、照片美学或品牌视觉系统评审。

默认审查偏好是：

- 可读性优先于装饰性
- 语义清晰优先于信息堆叠
- 页面适配优先于把所有内容塞进一张图
- 可执行修复指令优先于泛泛的审美点评

## 许可证

MIT License，详见 `LICENSE`。
