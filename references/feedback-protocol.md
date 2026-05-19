# Feedback Protocol

这个协议定义审查 skill 如何向原生出图 skill 回传结果。

目标不是写一段泛泛点评，而是输出一份“生成器可执行”的修复说明。

## 一、输入契约

建议传给审查 skill 的上下文至少包括：

```json
{
  "task": {
    "goal": "用一张机制图解释数据流如何从 PS DDR 经 SGL 调度到 NVMe 写入路径",
    "diagram_type": "mechanism",
    "page_mode": "single-figure-slide",
    "page_budget": {
      "max_width": 1120,
      "max_height": 520,
      "target_viewport": "1280x720"
    }
  },
  "artifacts": {
    "svg_path": "path/to/diagram.svg",
    "html_path": "path/to/deck.html",
    "svg_label": "SGL 数据地址映射机制图",
    "svg_index": 4,
    "preview_path": "path/to/diagram.png"
  },
  "structure": {
    "nodes": ["PS DDR", "SGL Fetch", "CDMA", "PL DDR", "NVMe Engine"],
    "edges": ["E1", "E2", "E3", "E4"],
    "groups": ["control plane", "data path"],
    "primary_flow": ["PS DDR", "SGL Fetch", "CDMA", "NVMe Engine"]
  },
  "iteration": {
    "round": 1,
    "last_changes": []
  }
}
```

说明：

- 如果存在独立 SVG 文件，优先传 `svg_path`
- 如果图是内联在 HTML 中的，则传 `html_path`，并优先补 `svg_label` 或 `svg_index`
- `svg_label` 推荐直接使用内联 SVG 的 `aria-label`
- 如果两者都没有，审查层也可以直接接收一段原始 `svg_source`
## 二、输出契约

建议审查结果严格使用以下结构：

```json
{
  "decision": "revise",
  "summary": "语义完整，但主流程连线拥挤，右侧重心过高，标签冲突导致可读性下降。",
  "hard_failures": [
    {
      "id": "HF-01",
      "category": "arrow",
      "object": "E3",
      "rule_type": "arrow-through-component",
      "issue": "箭头穿过 NVMe Engine 模块内部",
      "impact": "破坏主流程识别",
      "required_action": "改为两段折线，从 CDMA 右边中点出发后再下折进入目标模块左边中点"
    }
  ],
  "soft_scores": {
    "layout_balance": 18,
    "arrow_harmony": 16,
    "text_readability": 15,
    "visual_hierarchy": 12,
    "style_consistency": 13,
    "total": 74
  },
  "findings": [
    {
      "id": "F-01",
      "severity": "high",
      "category": "layout",
      "object": "right cluster",
      "evidence": "右侧 3 个模块间距明显小于左侧，导致视觉重心偏右",
      "impact": "留白失衡，第一眼焦点被局部拥挤吸走",
      "action": "将右侧模块组整体左移 40 px，并补齐与中部模块的层间间距"
    },
    {
      "id": "F-02",
      "severity": "medium",
      "category": "label",
      "object": "L2",
      "evidence": "标签贴近箭头转折点且无底板",
      "impact": "缩放后容易与折线混淆",
      "action": "标签外移 12 px，并添加浅底色标签底板"
    },
    {
      "id": "F-03",
      "severity": "high",
      "category": "arrow",
      "object": "E4 vertical segment",
      "evidence": "竖直折线与目标模块左边框平行贴靠，间距过小且贴靠长度过长",
      "impact": "边框与连线在视觉上粘连，削弱模块边界识别",
      "action": "将该段折线整体外移 12 到 16 px，或缩短其与边框平行的长度"
    }
  ],
  "repair_plan": [
    "保持现有语义与模块集合不变",
    "将主流程重排为更稳定的横向 5 列阅读路径",
    "所有主流程箭头改为正交折线并吸附边中点",
    "次要注释移出主图主体，改为图下注释",
    "统一同级模块宽度与箭头头部尺寸"
  ],
  "generator_brief": {
    "preserve": [
      "节点语义",
      "主流程顺序",
      "control plane 与 data path 的分组语义"
    ],
    "change": [
      "横向重排主流程",
      "为 E2 和 E3 重新布线",
      "降低右侧拥挤度",
      "减少模块内长句",
      "消除与模块边框长距离贴靠的折线段"
    ],
    "avoid": [
      "新增解释性文字",
      "继续缩小字体",
      "使用长斜线跨层连接",
      "让折线长距离贴着模块边框行走"
    ]
  },
  "next_step": {
    "mode": "regenerate",
    "reason": "存在硬失败项，且总分低于直接通过阈值"
  }
}
```

## 三、字段说明

### `decision`

只允许以下三个值：

- `accept`：可以直接接受
- `revise`：需要基于回授继续生成
- `split`：当前信息密度不适合继续压缩，应拆成两张图或两页

### `hard_failures`

必须只包含真正阻止通过的问题。
不要把轻微风格问题塞进这里。

如果硬失败来自 `scripts/svg-hard-check.mjs`，建议额外补一个 `rule_type` 字段，并把脚本输出里的 `repairHint` 直接写进 `required_action`。

### `soft_scores`

建议保持维度稳定，便于多轮比较。
如果维度变化，原生 skill 很难学习上一轮与下一轮的差异。

### `findings`

用于承载非阻断但仍值得修复的问题。
每条都必须指向具体对象或区域。

### `repair_plan`

这是人类可读的修复摘要，按优先级排列。

### `generator_brief`

这是回传给原生出图 skill 的核心字段。
它必须尽量短、尽量硬、尽量可执行。

推荐固定三段：

- `preserve`：哪些语义不能动
- `change`：本轮必须改什么
- `avoid`：本轮禁止再犯什么问题

如果脚本输出里存在以下失败类型，应至少产生一条一一对应的 `change` 或 `avoid`：

- `arrow-too-short-for-head` -> 明确要求增加可见杆部长或拉开模块距离
- `arrowhead-too-close-to-bend` -> 明确要求拉开拐点与箭头头部间距
- `arrow-end-tangent-to-edge` -> 明确要求末段垂直接边，删除沿边滑入段
- `arrow-start-tangent-to-edge` -> 明确要求首段垂直离边，将第一个拐点移出方框外侧
- `arrow-hugs-component-border` -> 明确要求外移平行段或缩短贴边长度
- `arrow-shaft-overlap` -> 明确要求把重叠杆部拆成独立走廊、错开通道或改走不同接边
- `arrow-unnecessary-bends` -> 明确要求改为直线或单拐点路径

不要把这些动作压缩成“优化箭头”“调整一下连线”这类模糊表述。

## 四、推荐的审查回合规则

第 1 轮：优先抓结构性失败

- 是否超预算
- 是否重叠
- 是否穿线
- 主流程是否清楚

第 2 轮：优先修视觉秩序

- 重心
- 留白
- 同级模块一致性
- 标签节奏

第 3 轮：只做收口

- 线宽
- 箭头头部比例
- 圆角
- 局部风格统一

如果第 2 轮后仍存在明显硬失败项，通常说明问题不在微调，而在图过于复杂，应考虑 `split`。

## 2026-05-07 hard-failure additions

When the hard checker reports these types, include one concrete `generator_brief.change` or `generator_brief.avoid` item for each finding:

- `text-overlaps-component` -> move the label into clear whitespace, shorten or wrap the label, enlarge the host box, or move the neighboring block so the text box no longer intersects a component.
- `arrow-overlaps-text` -> reroute the connector through a separate lane, move the label outside the shaft corridor, or reserve a label clearance zone so no arrow segment crosses the text bounds.

Do not collapse either issue into generic wording such as "adjust text" or "optimize connectors"; the repair instruction must identify the offending label or connector and the intended clearance direction.
