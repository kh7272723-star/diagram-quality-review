# Review Loop Template

这个模板用于把“原生 SVG 出图 skill”和“diagram-quality-review 审查 skill”串成一个稳定回路。

它不是新的画图规范，而是编排协议。

## 一、推荐回路

固定使用以下闭环：

1. 原生出图 skill 生成 SVG 与预览图
2. 若可定位 SVG 或 HTML 图源，先运行 `scripts/svg-hard-check.mjs`，并把失败项附到审查上下文
3. 审查 skill 执行质量门禁并输出结构化报告
3. 若 `decision=revise`，则把 `generator_brief` 回传给原生出图 skill
4. 若 `decision=split`，则停止微调并改为拆图方案
5. 若 `decision=accept`，则结束本轮

补充约束：

- 只要 `scripts/svg-hard-check.mjs` 仍有失败项，本轮不得 `accept`
- 若脚本输出含 `repairHint`，应原样抄入 `hard_failures.required_action`
- 回传给原生出图 skill 的 `generator_brief` 必须逐条覆盖这些 `repairHint`

## 二、包装型调用模板

可将下面这段作为上层 prompt 的骨架，再填入你的具体图任务。

```text
你现在要扮演一个“技术图生成与审查编排器”，串联两个角色：

角色 A：原生 SVG 出图 skill
角色 B：diagram-quality-review 审查 skill

目标：围绕同一张图执行最多 3 轮“生成 -> 审查 -> 重生”，直到通过或判断应拆图。

图任务：
- 结论句：{结论句}
- 图类型：{图类型}
- 页面模式：{single-figure-slide 或 mixed-layout}
- 页面预算：{最大宽高 / 目标视口}
- 必保留语义：{必须保留的节点、分组、主流程}
- 风格约束：{例如 warm academic / blueprint annotations}

第 1 步：调用原生 SVG 出图 skill，输出：
- SVG 文件
- 预览图
- 结构摘要：节点、边、分组、主流程

第 2 步：调用 diagram-quality-review 审查 skill，并提供：
- 图任务
- 页面预算
- SVG
- 预览图
- 结构摘要
- 若可用，附上 `scripts/svg-hard-check.mjs --json` 的输出
- 当前轮次
- 上一轮改动摘要

第 3 步：如果审查结果为 `revise`，则将 `generator_brief` 原样回传给原生 SVG 出图 skill，并附加以下硬要求：
- 不改变核心语义
- 优先修复硬失败项
- 不要新增解释性长句
- 不要靠缩小字体解决问题
- 若本轮存在 `arrow-too-short-for-head`、`arrowhead-too-close-to-bend`、`arrow-end-tangent-to-edge`、`arrow-hugs-component-border`、`arrow-unnecessary-bends`，不得省略对应的逐条修复动作

第 4 步：如果审查结果为 `split`，则不要继续微调当前图，而是改为输出：
- 建议拆成几张图
- 每张图各自承担什么结论
- 每张图保留哪些节点与连线

第 5 步：如果审查结果为 `accept`，则输出最终图与最终通过理由。

每一轮都必须显式记录：
- 当前轮次
- 本轮新增问题
- 本轮已修复问题
- 下一轮必须修什么
```

## 三、传回原生 skill 的最小指令模板

如果你不想每次都传整个 JSON 报告，可以至少传这一段最小指令：

```text
请基于上一轮图继续生成，不改变核心语义。

必须保留：
- {preserve-1}
- {preserve-2}

本轮必须修改：
- {change-1}
- {change-2}
- {change-3}

本轮禁止：
- {avoid-1}
- {avoid-2}

优先修复硬失败项，再处理局部美观问题。
如果仍然超出页面预算，不要继续缩小字体，直接转为拆图方案。
```

## 四、适合答辩图的默认判停规则

建议使用以下规则：

- 最多 3 轮
- 第 1 轮解决结构性错误
- 第 2 轮解决构图与视觉秩序
- 第 3 轮只做收口
- 若第 2 轮后仍有明显硬失败，直接切换到拆图

## 五、对原生出图 skill 的额外要求

为了让审查回路更稳定，建议要求原生出图 skill 每轮都输出：

- 本轮图的目标句
- 节点列表
- 边列表
- 当前布局假设
- 本轮相对上一轮改了什么

没有这些信息，审查 skill 只能做“看图点评”，很难稳定指导下一轮生成。