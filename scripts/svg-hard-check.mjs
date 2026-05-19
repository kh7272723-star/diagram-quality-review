import fs from "node:fs";
import path from "node:path";

const MAX_BORDER_HUG_GAP = 8;
const MIN_BORDER_HUG_LENGTH = 18;
const MIN_BORDER_HUG_RATIO = 0.6;
const MIN_ARROW_SHAFT_FALLBACK = 10;
const ARROWHEAD_CLEARANCE_PADDING = 4;
const MIN_TANGENTIAL_ENDPOINT_SEGMENT = 6;
const MIN_VISIBLE_SHAFT_LENGTH = 14;
const MAX_ARROW_OVERLAP_GAP = 4;
const MIN_ARROW_OVERLAP_LENGTH = 24;
const MIN_TEXT_INSET = 3;
const TEXT_HEIGHT_RATIO = 1.05;
const TEXT_BASELINE_ASCENT_RATIO = 0.82;
const MIN_TEXT_COMPONENT_OCCLUSION_AREA = 18;
const MIN_TEXT_COMPONENT_OCCLUSION_RATIO = 0.3;
const TEXT_ARROW_OCCLUSION_PADDING = 2;
const MIN_TEXT_ARROW_OCCLUSION_LENGTH = 8;
const MIN_PRESENTATION_FONT_SIZE = 11;
const MIN_PRESENTATION_ARROWHEAD_SIZE = 9;
const MAX_ARROWHEAD_SIZE_DELTA_SAME_STYLE = 2.5;
const MIN_FLOATING_ENDPOINT_GAP = 16;
const MAX_FLOATING_ENDPOINT_GAP = 32;
const MIN_FLOATING_START_GAP = 12;
const MAX_FLOATING_START_GAP = 32;
const MAX_ENDPOINT_COMPONENT_AREA = 50000;

const { inputPath, jsonOnly, label, index } = parseCliArgs(process.argv.slice(2));

if (!inputPath) {
  console.error("Usage: node svg-hard-check.mjs <svg-or-html-file> [--label=...] [--index=N] [--json]");
  process.exit(1);
}

const source = resolveSource(inputPath, { label, index });
const svg = stripIgnoredBlocks(source.svg);
const canvas = parseCanvas(svg);
const markerMap = extractMarkerMap(source.svg);
const shapes = extractShapes(svg, canvas, markerMap);
const textNodes = extractTextNodes(svg);
const allComponents = shapes.filter((shape) => shape.role === "component");
const attachmentComponents = shapes.filter((shape) => shape.role === "component" || shape.role === "container");
const components = filterComponents(shapes, canvas);
const arrows = shapes.filter((shape) => shape.role === "arrow");
const failures = [
  ...findOverflowFailures(components, canvas),
  ...findOverlapFailures(components),
  ...findTextOverflowFailures(textNodes, components),
  ...findSmallTextFailures(textNodes),
  ...findTextComponentOcclusionFailures(textNodes, components),
  ...findTextArrowOcclusionFailures(textNodes, arrows, components),
  ...findArrowCrossingFailures(arrows, components),
  ...findArrowBorderHuggingFailures(arrows, components),
  ...findArrowShaftOverlapFailures(arrows),
  ...findArrowheadSizeConsistencyFailures(arrows),
  ...findArrowEndpointFailures(arrows),
  ...findArrowEndpointAttachmentFailures(arrows, components, attachmentComponents),
  ...findBidirectionalArrowOrientationFailures(arrows),
  ...findBidirectionalArrowAttachmentFailures(arrows, allComponents),
  ...findArrowEndpointTangentFailures(arrows, allComponents),
  ...findArrowStartTangentFailures(arrows, allComponents),
  ...findArrowRoutingSimplicityFailures(arrows, components),
];
const annotatedFailures = attachRepairHints(failures);

const report = {
  file: path.basename(inputPath),
  source,
  canvas,
  summary: {
    componentCount: components.length,
    arrowCount: arrows.length,
    failureCount: annotatedFailures.length,
  },
  failures: annotatedFailures,
};

if (jsonOnly) {
  console.log(JSON.stringify(report, null, 2));
} else {
  printHumanReport(report);
}

process.exit(failures.length > 0 ? 2 : 0);

function stripIgnoredBlocks(source) {
  return source
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<defs\b[\s\S]*?<\/defs>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, "");
}

function parseCliArgs(args) {
  const parsed = {
    inputPath: null,
    jsonOnly: false,
    label: null,
    index: null,
  };

  for (const arg of args) {
    if (arg === "--json") {
      parsed.jsonOnly = true;
      continue;
    }

    if (arg.startsWith("--label=")) {
      parsed.label = arg.slice("--label=".length);
      continue;
    }

    if (arg.startsWith("--index=")) {
      const value = Number(arg.slice("--index=".length));
      if (Number.isInteger(value) && value >= 1) {
        parsed.index = value;
      }
      continue;
    }

    if (!parsed.inputPath) {
      parsed.inputPath = arg;
    }
  }

  return parsed;
}

function resolveSource(inputPath, options) {
  const raw = fs.readFileSync(inputPath, "utf8");
  const looksLikeHtml = /<html\b|<!doctype html/i.test(raw) || inputPath.toLowerCase().endsWith(".html");
  if (!looksLikeHtml) {
    return {
      type: "svg-file",
      selectedLabel: null,
      selectedIndex: 1,
      totalSvgs: 1,
      svg: raw,
    };
  }

  const blocks = extractSvgBlocks(raw);
  if (blocks.length === 0) {
    throw new Error("No inline <svg> blocks found in HTML file");
  }

  let selected = null;
  if (options.label) {
    selected = blocks.find((block) => block.label === options.label);
    if (!selected) {
      const labels = blocks.map((block) => block.label).filter(Boolean);
      throw new Error(`No inline SVG found for label: ${options.label}${labels.length ? `. Available labels: ${labels.join(", ")}` : ""}`);
    }
  } else if (options.index) {
    selected = blocks[options.index - 1] || null;
    if (!selected) {
      throw new Error(`No inline SVG found at 1-based index ${options.index}. Total SVGs: ${blocks.length}`);
    }
  } else {
    selected = blocks[0];
  }

  return {
    type: "inline-svg-from-html",
    selectedLabel: selected.label,
    selectedIndex: selected.index,
    totalSvgs: blocks.length,
    svg: selected.svg,
  };
}

function extractSvgBlocks(source) {
  const matches = source.match(/<svg\b[\s\S]*?<\/svg>/gi) || [];
  return matches.map((svg, offset) => {
    const openTag = svg.match(/<svg\b([^>]*)>/i);
    const attrs = openTag ? parseAttributes(openTag[1]) : {};
    return {
      index: offset + 1,
      label: attrs["aria-label"] || attrs.id || null,
      svg,
    };
  });
}
function parseCanvas(source) {
  const svgMatch = source.match(/<svg\b([^>]*)>/i);
  if (!svgMatch) {
    throw new Error("Missing <svg> root element");
  }

  const attrs = parseAttributes(svgMatch[1]);
  const viewBox = attrs.viewBox || attrs.viewbox;
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((value) => Number.isFinite(value))) {
      return {
        x: parts[0],
        y: parts[1],
        width: parts[2],
        height: parts[3],
      };
    }
  }

  const width = parseLength(attrs.width);
  const height = parseLength(attrs.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error("SVG must define a numeric viewBox or width/height");
  }

  return { x: 0, y: 0, width, height };
}

function extractShapes(source, canvas, markerMap) {
  const shapes = [];
  const tagPattern = /<(rect|circle|ellipse|line|path|polyline)\b([^>]*)\/?>/gi;
  let match;
  let index = 0;

  while ((match = tagPattern.exec(source))) {
    const tag = match[1].toLowerCase();
    const attrs = parseAttributes(match[2]);
    const role = inferRole(tag, attrs);
    if (!role) {
      continue;
    }

    const id = attrs.id || `${role}-${tag}-${index++}`;
    if (role === "component" || role === "container") {
      const component = buildComponent(tag, id, attrs, canvas);
      if (component) {
        shapes.push(component);
      }
      continue;
    }

    const arrow = buildArrow(tag, id, attrs, markerMap);
    if (arrow) {
      shapes.push(arrow);
    }
  }

  return shapes;
}

function parseAttributes(source) {
  const attrs = {};
  const pattern = /([:\w-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match;

  while ((match = pattern.exec(source))) {
    attrs[match[1]] = match[3] ?? match[4] ?? "";
  }

  return attrs;
}

function extractMarkerMap(source) {
  const markers = {};
  const pattern = /<marker\b([^>]*)>([\s\S]*?)<\/marker>/gi;
  let match;

  while ((match = pattern.exec(source))) {
    const attrs = parseAttributes(match[1]);
    if (!attrs.id) {
      continue;
    }

    markers[attrs.id] = {
      id: attrs.id,
      markerWidth: parseLength(attrs.markerWidth, 0),
      markerHeight: parseLength(attrs.markerHeight, 0),
      refX: parseLength(attrs.refX, 0),
      refY: parseLength(attrs.refY, 0),
      orient: String(attrs.orient || "").trim().toLowerCase(),
    };
  }

  return markers;
}

function extractTextNodes(source) {
  const textNodes = [];
  const pattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match;
  let index = 0;

  while ((match = pattern.exec(source))) {
    const attrs = parseAttributes(match[1]);
    const text = stripInlineMarkup(match[2]).replace(/\s+/g, " ").trim();
    if (!text) {
      continue;
    }

    const x = parseLength(attrs.x);
    const y = parseLength(attrs.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      continue;
    }

    textNodes.push({
      id: attrs.id || `text-${index++}`,
      text,
      x,
      y,
      attrs,
      fontSize: parseLength(attrs["font-size"], 16),
      textAnchor: String(attrs["text-anchor"] || "start").trim().toLowerCase(),
      dominantBaseline: String(attrs["dominant-baseline"] || "").trim().toLowerCase(),
    });
  }

  return textNodes;
}

function stripInlineMarkup(source) {
  return source.replace(/<[^>]+>/g, "");
}

function inferRole(tag, attrs) {
  const explicitRole = attrs["data-diagram-role"] || attrs["data-role"];
  if (explicitRole === "component" || explicitRole === "arrow" || explicitRole === "container") {
    return explicitRole;
  }

  const hasArrowMarker = Boolean(attrs["marker-start"] || attrs["marker-end"]);
  const hasArrowTip = attrs["data-arrow-tip-x"] !== undefined && attrs["data-arrow-tip-y"] !== undefined;

  if (tag === "line") {
    return "arrow";
  }

  if (tag === "polyline") {
    return "arrow";
  }

  if (tag === "path" && (hasArrowMarker || hasArrowTip)) {
    return "arrow";
  }

  if (tag === "path" && attrs.stroke && attrs.fill && attrs.fill !== "none") {
    return "component";
  }

  if ((tag === "rect" || tag === "circle" || tag === "ellipse") && attrs.stroke) {
    return "component";
  }

  return null;
}

function buildComponent(tag, id, attrs) {
  const explicitRole = attrs["data-diagram-role"] || attrs["data-role"] || null;
  const role = explicitRole === "container" ? "container" : "component";

  if (tag === "rect") {
    const x = parseLength(attrs.x, 0);
    const y = parseLength(attrs.y, 0);
    const width = parseLength(attrs.width);
    const height = parseLength(attrs.height);
    if (!isFiniteBox({ x, y, width, height })) {
      return null;
    }

    return {
      id,
      role,
      explicitRole,
      kind: "rect",
      attrs,
      bbox: { x, y, width, height },
    };
  }

  if (tag === "circle") {
    const cx = parseLength(attrs.cx);
    const cy = parseLength(attrs.cy);
    const r = parseLength(attrs.r);
    if (![cx, cy, r].every(Number.isFinite)) {
      return null;
    }

    return {
      id,
      role,
      explicitRole,
      kind: "circle",
      attrs,
      cx,
      cy,
      r,
      bbox: { x: cx - r, y: cy - r, width: r * 2, height: r * 2 },
    };
  }

  if (tag === "ellipse") {
    const cx = parseLength(attrs.cx);
    const cy = parseLength(attrs.cy);
    const rx = parseLength(attrs.rx);
    const ry = parseLength(attrs.ry);
    if (![cx, cy, rx, ry].every(Number.isFinite)) {
      return null;
    }

    return {
      id,
      role,
      explicitRole,
      kind: "ellipse",
      attrs,
      cx,
      cy,
      rx,
      ry,
      bbox: { x: cx - rx, y: cy - ry, width: rx * 2, height: ry * 2 },
    };
  }

  if (tag === "path") {
    const d = attrs.d || "";
    const points = flattenPath(d);
    if (points.length < 2) {
      return null;
    }

    const bbox = bboxFromRectLikePath(d) || bboxFromPoints(points);
    if (!isFiniteBox(bbox)) {
      return null;
    }

    return {
      id,
      role,
      explicitRole,
      kind: "path",
      attrs,
      points,
      bbox,
    };
  }

  return null;
}

function buildArrow(tag, id, attrs, markerMap) {
  const markerStartId = extractMarkerId(attrs["marker-start"]);
  const markerEndId = extractMarkerId(attrs["marker-end"]);
  const strokeWidth = parseLength(attrs["stroke-width"], 1);
  const arrowheadSize = parseLength(attrs["data-arrowhead-size"]);

  if (tag === "line") {
    const x1 = parseLength(attrs.x1);
    const y1 = parseLength(attrs.y1);
    const x2 = parseLength(attrs.x2);
    const y2 = parseLength(attrs.y2);
    if (![x1, y1, x2, y2].every(Number.isFinite)) {
      return null;
    }

    return {
      id,
      role: "arrow",
      kind: "line",
      attrs,
      strokeWidth,
      arrowheadSize,
      markerStart: markerStartId ? markerMap[markerStartId] || null : null,
      markerEnd: markerEndId ? markerMap[markerEndId] || null : null,
      points: [
        { x: x1, y: y1 },
        { x: x2, y: y2 },
      ],
    };
  }

  if (tag === "path") {
    const d = attrs.d || "";
    const points = flattenPath(d);
    if (points.length < 2) {
      return null;
    }

    return {
      id,
      role: "arrow",
      kind: "path",
      attrs,
      strokeWidth,
      arrowheadSize,
      markerStart: markerStartId ? markerMap[markerStartId] || null : null,
      markerEnd: markerEndId ? markerMap[markerEndId] || null : null,
      points,
    };
  }

  if (tag === "polyline") {
    const points = parsePointList(attrs.points || "");
    const tipX = parseLength(attrs["data-arrow-tip-x"]);
    const tipY = parseLength(attrs["data-arrow-tip-y"]);
    let hasCustomTipPoint = false;
    if (Number.isFinite(tipX) && Number.isFinite(tipY)) {
      points.push({ x: tipX, y: tipY });
      hasCustomTipPoint = true;
    }

    if (points.length < 2) {
      return null;
    }

    return {
      id,
      role: "arrow",
      kind: "polyline",
      attrs,
      strokeWidth,
      arrowheadSize,
      hasCustomTipPoint,
      markerStart: markerStartId ? markerMap[markerStartId] || null : null,
      markerEnd: markerEndId ? markerMap[markerEndId] || null : null,
      points,
    };
  }

  if (tag === "path") {
    const points = flattenPath(attrs.d || "");
    if (points.length < 2) {
      return null;
    }

    const bbox = bboxFromPoints(points);
    if (!isFiniteBox(bbox)) {
      return null;
    }

    return {
      id,
      role: "component",
      explicitRole,
      kind: "path",
      attrs,
      points,
      bbox,
    };
  }

  return null;
}

function filterComponents(shapes, canvas) {
  const components = shapes.filter((shape) => shape.role === "component");
  return components.filter((shape) => {
    if (isLikelyContainer(shape, components, canvas)) {
      return false;
    }

    if (shape.explicitRole === "component") {
      return true;
    }

    return !isLikelyNestedDetail(shape, components);
  });
}

function isLikelyNestedDetail(shape, allComponents) {
  const area = shape.bbox.width * shape.bbox.height;
  return allComponents.some((other) => {
    if (other.id === shape.id) {
      return false;
    }

    const otherArea = other.bbox.width * other.bbox.height;
    if (otherArea <= 0) {
      return false;
    }

    if (bboxContains(other.bbox, shape.bbox, 1)) {
      return area / otherArea <= 0.65;
    }

    if (area / otherArea > 0.15) {
      return false;
    }

    const overlap = intersectBbox(shape.bbox, other.bbox);
    if (!overlap) {
      return false;
    }

    const overlapArea = overlap.width * overlap.height;
    const overlapRatio = overlapArea / area;
    if (overlapRatio < 0.6) {
      return false;
    }

    const centerX = shape.bbox.x + shape.bbox.width / 2;
    const centerY = shape.bbox.y + shape.bbox.height / 2;
    return centerX >= other.bbox.x - 18
      && centerX <= other.bbox.x + other.bbox.width + 18
      && centerY >= other.bbox.y - 18
      && centerY <= other.bbox.y + other.bbox.height + 18;
  });
}

function isLikelyContainer(shape, allComponents, canvas) {
  if (shape.kind !== "rect") {
    return false;
  }

  const dashed = Boolean(shape.attrs["stroke-dasharray"]);
  const noFill = !shape.attrs.fill || shape.attrs.fill === "none";
  if (!dashed && !noFill) {
    return false;
  }

  const containsCount = allComponents.filter((other) => {
    if (other.id === shape.id) {
      return false;
    }

    return bboxContains(shape.bbox, other.bbox, 2);
  }).length;

  return containsCount >= 2 && (shape.bbox.width > canvas.width * 0.2 || shape.bbox.height > canvas.height * 0.2);
}

function findOverflowFailures(components, canvas) {
  return components.flatMap((component) => {
    const { x, y, width, height } = component.bbox;
    const overflow = {
      left: Math.max(0, canvas.x - x),
      top: Math.max(0, canvas.y - y),
      right: Math.max(0, x + width - (canvas.x + canvas.width)),
      bottom: Math.max(0, y + height - (canvas.y + canvas.height)),
    };

    const total = overflow.left + overflow.top + overflow.right + overflow.bottom;
    if (total <= 0) {
      return [];
    }

    return [{
      type: "canvas-overflow",
      severity: "hard",
      objectIds: [component.id],
      details: { overflow },
      message: `${component.id} exceeds the SVG canvas bounds`,
    }];
  });
}

function findOverlapFailures(components) {
  const failures = [];

  for (let i = 0; i < components.length; i += 1) {
    for (let j = i + 1; j < components.length; j += 1) {
      const first = components[i];
      const second = components[j];
      const overlap = intersectBbox(first.bbox, second.bbox);
      if (!overlap) {
        continue;
      }

      failures.push({
        type: "component-overlap",
        severity: "hard",
        objectIds: [first.id, second.id],
        details: { overlap },
        message: `${first.id} overlaps ${second.id}`,
      });
    }
  }

  return failures;
}

function findTextOverflowFailures(textNodes, components) {
  const rectComponents = components.filter((component) => component.kind === "rect");

  return textNodes.flatMap((textNode) => {
    const hostComponent = findTextHostComponent(textNode, rectComponents);
    if (!hostComponent) {
      return [];
    }

    const innerBox = insetBbox(hostComponent.bbox, Math.max(MIN_TEXT_INSET, textNode.fontSize * 0.15));
    if (!isFiniteBox(innerBox) || innerBox.width <= 0 || innerBox.height <= 0) {
      return [];
    }

    const estimatedBox = estimateTextBounds(textNode);
    if (bboxContains(innerBox, estimatedBox, 0)) {
      return [];
    }

    return [{
      type: "text-overflows-component",
      severity: "hard",
      objectIds: [textNode.id, hostComponent.id],
      details: {
        text: textNode.text,
        fontSize: textNode.fontSize,
        estimatedBox,
        innerBox,
      },
      message: `${textNode.id} is estimated to exceed the inner bounds of ${hostComponent.id}`,
    }];
  });
}

function findTextComponentOcclusionFailures(textNodes, components) {
  const failures = [];

  for (const textNode of textNodes) {
    if (isLikelyFooterText(textNode)) {
      continue;
    }

    const estimatedBox = estimateTextBounds(textNode);
    if (!isFiniteBox(estimatedBox) || estimatedBox.width <= 0 || estimatedBox.height <= 0) {
      continue;
    }

    const textArea = estimatedBox.width * estimatedBox.height;
    for (const component of components) {
      if (pointInsideShape({ x: textNode.x, y: textNode.y }, component, 2)) {
        continue;
      }

      const overlap = intersectBbox(estimatedBox, component.bbox);
      if (!overlap) {
        continue;
      }

      const overlapArea = overlap.width * overlap.height;
      const componentArea = component.bbox.width * component.bbox.height;
      const overlapRatio = overlapArea / Math.min(textArea, componentArea);
      if (overlapArea < MIN_TEXT_COMPONENT_OCCLUSION_AREA || overlapRatio < MIN_TEXT_COMPONENT_OCCLUSION_RATIO) {
        continue;
      }

      failures.push({
        type: "text-overlaps-component",
        severity: "hard",
        objectIds: [textNode.id, component.id],
        details: {
          text: textNode.text,
          estimatedBox,
          componentBox: component.bbox,
          overlap,
          overlapRatio,
        },
        message: `${textNode.id} overlaps ${component.id} instead of sitting in clear whitespace or inside its own host box`,
      });
    }
  }

  return dedupeFailures(failures);
}

function isLikelyFooterText(textNode) {
  return textNode.y >= 680;
}

function findSmallTextFailures(textNodes) {
  return textNodes.flatMap((textNode) => {
    if (isLikelyFooterText(textNode)) {
      return [];
    }

    if (!Number.isFinite(textNode.fontSize) || textNode.fontSize <= 0) {
      return [];
    }

    if (textNode.fontSize >= MIN_PRESENTATION_FONT_SIZE) {
      return [];
    }

    if ((textNode.text || "").trim().length <= 1) {
      return [];
    }

    return [{
      type: "projector-small-text",
      severity: "hard",
      objectIds: [textNode.id],
      details: {
        text: textNode.text,
        fontSize: textNode.fontSize,
        minimumFontSize: MIN_PRESENTATION_FONT_SIZE,
      },
      message: `${textNode.id} uses ${textNode.fontSize}px text, below the ${MIN_PRESENTATION_FONT_SIZE}px projection readability floor`,
    }];
  });
}

function findTextArrowOcclusionFailures(textNodes, arrows, components) {
  const failures = [];
  const hostComponents = components.filter((component) => component.kind === "rect" || component.kind === "path");

  for (const textNode of textNodes) {
    const estimatedBox = estimateTextBounds(textNode);
    if (!isFiniteBox(estimatedBox) || estimatedBox.width <= 0 || estimatedBox.height <= 0) {
      continue;
    }

    const hostComponent = findTextHostComponent(textNode, hostComponents);
    if (hostComponent && bboxContains(insetBbox(hostComponent.bbox, Math.max(MIN_TEXT_INSET, textNode.fontSize * 0.15)), estimatedBox, 0)) {
      continue;
    }

    for (const arrow of arrows) {
      for (let index = 0; index < arrow.points.length - 1; index += 1) {
        const from = arrow.points[index];
        const to = arrow.points[index + 1];
        const hit = findSegmentTextBoxHit(from, to, estimatedBox, arrow.strokeWidth);
        if (!hit) {
          continue;
        }

        failures.push({
          type: "arrow-overlaps-text",
          severity: "hard",
          objectIds: [arrow.id, textNode.id],
          details: {
            text: textNode.text,
            estimatedBox,
            segment: { from, to },
            hit,
          },
          message: `${arrow.id} runs through the estimated bounds of ${textNode.id}, making the label vulnerable to occlusion`,
        });
      }
    }
  }

  return dedupeFailures(failures);
}

function findArrowCrossingFailures(arrows, components) {
  const failures = [];

  for (const arrow of arrows) {
    const start = arrow.points[0];
    const end = arrow.points[arrow.points.length - 1];

    for (const component of components) {
      if (pointInsideShape(start, component, 2) || pointInsideShape(end, component, 2)) {
        continue;
      }

      if (!polylineCrossesShape(arrow.points, component)) {
        continue;
      }

      failures.push({
        type: "arrow-through-component",
        severity: "hard",
        objectIds: [arrow.id, component.id],
        details: {
          arrowStart: start,
          arrowEnd: end,
        },
        message: `${arrow.id} crosses through ${component.id}`,
      });
    }
  }

  return failures;
}

function findTextHostComponent(textNode, components) {
  const candidates = components.filter((component) => pointInsideShape({ x: textNode.x, y: textNode.y }, component, 2));
  candidates.sort((first, second) => (first.bbox.width * first.bbox.height) - (second.bbox.width * second.bbox.height));
  return candidates[0] || null;
}

function estimateTextBounds(textNode) {
  const width = estimateTextWidth(textNode.text, textNode.fontSize);
  const height = textNode.fontSize * TEXT_HEIGHT_RATIO;
  let x = textNode.x;

  if (textNode.textAnchor === "middle") {
    x -= width / 2;
  } else if (textNode.textAnchor === "end") {
    x -= width;
  }

  let y = textNode.y - (textNode.fontSize * TEXT_BASELINE_ASCENT_RATIO);
  if (textNode.dominantBaseline === "middle" || textNode.dominantBaseline === "central") {
    y = textNode.y - (height / 2);
  }

  return { x, y, width, height };
}

function estimateTextWidth(text, fontSize) {
  let widthUnits = 0;

  for (const character of text) {
    if (/\s/.test(character)) {
      widthUnits += 0.33;
      continue;
    }

    if (/[\u2e80-\u9fff]/u.test(character)) {
      widthUnits += 1;
      continue;
    }

    if (/[A-Z0-9]/.test(character)) {
      widthUnits += 0.62;
      continue;
    }

    if (/[a-z]/.test(character)) {
      widthUnits += 0.56;
      continue;
    }

    if (/[\/().,:;+_\-]/.test(character)) {
      widthUnits += 0.38;
      continue;
    }

    widthUnits += 0.7;
  }

  return widthUnits * fontSize;
}

function findArrowBorderHuggingFailures(arrows, components) {
  const failures = [];

  for (const arrow of arrows) {
    for (let index = 0; index < arrow.points.length - 1; index += 1) {
      const from = arrow.points[index];
      const to = arrow.points[index + 1];

      for (const component of components) {
        const edgeHit = findParallelEdgeHit(from, to, component);
        if (!edgeHit) {
          continue;
        }

        failures.push({
          type: "arrow-hugs-component-border",
          severity: "hard",
          objectIds: [arrow.id, component.id],
          details: edgeHit,
          message: `${arrow.id} runs too close and parallel to the ${edgeHit.edge} edge of ${component.id}`,
        });
      }
    }
  }

  return dedupeFailures(failures);
}

function findArrowShaftOverlapFailures(arrows) {
  const failures = [];

  for (let i = 0; i < arrows.length; i += 1) {
    const firstSegments = getArrowSegments(arrows[i]);
    for (let j = i + 1; j < arrows.length; j += 1) {
      const secondSegments = getArrowSegments(arrows[j]);

      for (const firstSegment of firstSegments) {
        for (const secondSegment of secondSegments) {
          const overlap = findCollinearSegmentOverlap(firstSegment, secondSegment);
          if (!overlap) {
            continue;
          }

          failures.push({
            type: "arrow-shaft-overlap",
            severity: "hard",
            objectIds: [arrows[i].id, arrows[j].id],
            details: overlap,
            message: `${arrows[i].id} and ${arrows[j].id} have overlapping ${overlap.orientation} shaft segments`,
          });
        }
      }
    }
  }

  return dedupeFailures(failures);
}

function findArrowEndpointFailures(arrows) {
  const failures = [];

  for (const arrow of arrows) {
    const totalLength = polylineLength(arrow.points);
    const endThreshold = getArrowheadThreshold(arrow.markerEnd, arrow.strokeWidth, arrow.arrowheadSize);
    const startThreshold = getArrowheadThreshold(arrow.markerStart, arrow.strokeWidth);
    const hasEndArrowhead = Boolean(arrow.markerEnd) || Number.isFinite(arrow.arrowheadSize);
    const hasStartArrowhead = Boolean(arrow.markerStart);
    const endHeadAlreadyIncludedInPoints = Boolean(arrow.markerEnd) || Boolean(arrow.hasCustomTipPoint);
    const occupiedLength = (hasStartArrowhead ? startThreshold : 0) + (endHeadAlreadyIncludedInPoints ? endThreshold : 0);
    const visibleShaftLength = totalLength - occupiedLength;

    if ((hasStartArrowhead || hasEndArrowhead) && visibleShaftLength < MIN_VISIBLE_SHAFT_LENGTH) {
      failures.push({
        type: "arrow-too-short-for-head",
        severity: "hard",
        objectIds: [arrow.id],
        details: {
          totalLength,
          startThreshold,
          endThreshold,
          occupiedLength,
          visibleShaftLength,
          minimumVisibleShaft: MIN_VISIBLE_SHAFT_LENGTH,
          requiredMinimumLength: occupiedLength + MIN_VISIBLE_SHAFT_LENGTH,
        },
        message: `${arrow.id} does not leave enough visible shaft relative to its arrowhead size`,
      });
      continue;
    }

    if (hasEndArrowhead && arrow.points.length >= 3) {
      const end = arrow.points[arrow.points.length - 1];
      const base = arrow.points[arrow.points.length - 2];
      const beforeBase = arrow.points[arrow.points.length - 3];
      const baseToTip = distanceBetween(base, end);
      const hasCustomPolygonHead = Boolean(arrow.hasCustomTipPoint)
        && Number.isFinite(arrow.arrowheadSize)
        && Math.abs(baseToTip - arrow.arrowheadSize) <= arrow.strokeWidth + 2;
      const tailSegmentLength = hasCustomPolygonHead ? distanceBetween(beforeBase, base) : distanceBetween(base, end);
      const requiredClearance = hasCustomPolygonHead ? Math.max(MIN_VISIBLE_SHAFT_LENGTH * 0.65, arrow.arrowheadSize * 0.75) : endThreshold;
      if (tailSegmentLength < requiredClearance) {
        failures.push({
          type: "arrowhead-too-close-to-bend",
          severity: "hard",
          objectIds: [arrow.id],
          details: {
            side: "end",
            tailSegmentLength,
            requiredClearance,
          },
          message: `${arrow.id} turns too close to its arrowhead at the end`,
        });
      }
    }

    if (arrow.markerStart && arrow.points.length >= 3) {
      const start = arrow.points[0];
      const second = arrow.points[1];
      const firstSegmentLength = distanceBetween(start, second);
      if (firstSegmentLength < startThreshold) {
        failures.push({
          type: "arrowhead-too-close-to-bend",
          severity: "hard",
          objectIds: [arrow.id],
          details: {
            side: "start",
            tailSegmentLength: firstSegmentLength,
            requiredClearance: startThreshold,
          },
          message: `${arrow.id} turns too close to its arrowhead at the start`,
        });
      }
    }
  }

  return failures;
}

function findArrowEndpointAttachmentFailures(arrows, components, attachmentComponents = components) {
  const failures = [];
  const endpointComponents = components.filter(isEndpointSizedComponent);

  for (const arrow of arrows) {
    if (arrow.points.length < 2) {
      continue;
    }

    const hasAnyArrowhead = Boolean(arrow.markerStart)
      || Boolean(arrow.markerEnd)
      || Boolean(arrow.hasCustomTipPoint)
      || Number.isFinite(arrow.arrowheadSize);
    if (!hasAnyArrowhead) {
      continue;
    }

    const start = getVisualArrowStartPoint(arrow);
    const end = getVisualArrowEndPoint(arrow);
    const hasEndArrowhead = Boolean(arrow.markerEnd)
      || Boolean(arrow.hasCustomTipPoint)
      || Number.isFinite(arrow.arrowheadSize);
    const startAttachment = findRectEdgeAttachment(start, attachmentComponents, 6);
    const endAttachment = findRectEdgeAttachment(end, attachmentComponents, 6);
    const startInterior = findInteriorComponentAtPoint(start, endpointComponents);
    const endInterior = findInteriorComponentAtPoint(end, endpointComponents);

    if (startInterior && !startAttachment) {
      failures.push({
        type: "arrow-start-inside-component",
        severity: "hard",
        objectIds: [arrow.id, startInterior.id],
        details: { point: start, component: startInterior.id },
        message: `${arrow.id} starts inside ${startInterior.id} instead of departing from its edge or an external lane`,
      });
    }

    if (!startInterior && !startAttachment) {
      const nearbyStart = findNearbyEndpointComponent(start, endpointComponents, MAX_FLOATING_START_GAP, MIN_FLOATING_START_GAP);
      if (nearbyStart) {
        failures.push({
          type: "arrow-floating-start-near-component",
          severity: "hard",
          objectIds: [arrow.id, nearbyStart.component.id],
          details: { point: start, component: nearbyStart.component.id, gap: nearbyStart.distance },
          message: `${arrow.id} starts about ${Math.round(nearbyStart.distance)} px from ${nearbyStart.component.id}, making the source ambiguous`,
        });
      }
    }

    if (endInterior && !endAttachment) {
      failures.push({
        type: "arrow-end-inside-component",
        severity: "hard",
        objectIds: [arrow.id, endInterior.id],
        details: { point: end, component: endInterior.id },
        message: `${arrow.id} ends inside ${endInterior.id} instead of landing cleanly on the component edge`,
      });
      continue;
    }

    if (!hasEndArrowhead || endAttachment) {
      continue;
    }

    const nearby = findNearbyEndpointComponent(end, endpointComponents, MAX_FLOATING_ENDPOINT_GAP, MIN_FLOATING_ENDPOINT_GAP);
    if (!nearby) {
      continue;
    }

    failures.push({
      type: "arrow-floating-endpoint-near-component",
      severity: "hard",
      objectIds: [arrow.id, nearby.component.id],
      details: { point: end, component: nearby.component.id, gap: nearby.distance },
      message: `${arrow.id} arrowhead stops about ${Math.round(nearby.distance)} px from ${nearby.component.id}, making the target ambiguous`,
    });
  }

  return dedupeFailures(failures);
}

function findArrowheadSizeConsistencyFailures(arrows) {
  const failures = [];
  const grouped = new Map();

  for (const arrow of arrows) {
    if (!Number.isFinite(arrow.arrowheadSize)) {
      continue;
    }

    if (arrow.arrowheadSize < MIN_PRESENTATION_ARROWHEAD_SIZE) {
      failures.push({
        type: "arrowhead-too-small-for-presentation",
        severity: "hard",
        objectIds: [arrow.id],
        details: {
          arrowheadSize: arrow.arrowheadSize,
          minimumArrowheadSize: MIN_PRESENTATION_ARROWHEAD_SIZE,
          strokeWidth: arrow.strokeWidth,
        },
        message: `${arrow.id} arrowhead is too small to read reliably in a projected slide`,
      });
    }

    const key = [
      arrow.attrs.stroke || "",
      Number.isFinite(arrow.strokeWidth) ? arrow.strokeWidth.toFixed(1) : "",
      arrow.attrs["stroke-dasharray"] ? "dashed" : "solid",
    ].join("|");

    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key).push(arrow);
  }

  for (const [styleKey, group] of grouped) {
    if (group.length < 2) {
      continue;
    }

    const sizes = group.map((arrow) => arrow.arrowheadSize).filter(Number.isFinite);
    if (sizes.length < 2) {
      continue;
    }

    const minSize = Math.min(...sizes);
    const maxSize = Math.max(...sizes);
    if (maxSize - minSize <= MAX_ARROWHEAD_SIZE_DELTA_SAME_STYLE) {
      continue;
    }

    failures.push({
      type: "inconsistent-arrowhead-size",
      severity: "hard",
      objectIds: group.map((arrow) => arrow.id),
      details: {
        styleKey,
        minArrowheadSize: minSize,
        maxArrowheadSize: maxSize,
        allowedDelta: MAX_ARROWHEAD_SIZE_DELTA_SAME_STYLE,
      },
      message: `Arrows with the same stroke/color style use visibly different arrowhead sizes`,
    });
  }

  return failures;
}

function findBidirectionalArrowOrientationFailures(arrows) {
  const failures = [];

  for (const arrow of arrows) {
    if (!arrow.markerStart || !arrow.markerEnd) {
      continue;
    }

    if (!arrow.markerStart.id || arrow.markerStart.id !== arrow.markerEnd.id) {
      continue;
    }

    if (arrow.markerStart.orient === "auto-start-reverse") {
      continue;
    }

    failures.push({
      type: "bidirectional-arrowhead-direction",
      severity: "hard",
      objectIds: [arrow.id],
      details: {
        markerId: arrow.markerStart.id,
        orient: arrow.markerStart.orient || "unspecified",
      },
      message: `${arrow.id} reuses marker ${arrow.markerStart.id} at both ends without start reversal, so it can render like <---< instead of <--->`,
    });
  }

  return failures;
}

function findBidirectionalArrowAttachmentFailures(arrows, components) {
  const failures = [];

  for (const arrow of arrows) {
    if (!arrow.markerStart || !arrow.markerEnd) {
      continue;
    }

    const simplified = simplifyPolylineVertices(arrow.points);
    if (simplified.length < 2) {
      continue;
    }

    const start = simplified[0];
    const end = simplified[simplified.length - 1];
    const tolerance = arrow.strokeWidth + 3;
    const startAttachment = findRectEdgeAttachment(start, components, tolerance);
    const endAttachment = findRectEdgeAttachment(end, components, tolerance);

    // Skip free-floating legend arrows where neither end is meant to connect to a module.
    if (!startAttachment && !endAttachment) {
      continue;
    }

    if (startAttachment && endAttachment) {
      continue;
    }

    failures.push({
      type: "bidirectional-arrow-detached-end",
      severity: "hard",
      objectIds: [arrow.id],
      details: {
        detachedSides: [startAttachment ? null : "start", endAttachment ? null : "end"].filter(Boolean),
        startAttachment: startAttachment ? { componentId: startAttachment.component.id, edge: startAttachment.edge } : null,
        endAttachment: endAttachment ? { componentId: endAttachment.component.id, edge: endAttachment.edge } : null,
      },
      message: `${arrow.id} uses two arrowheads but only one end is actually attached to a module edge`,
    });
  }

  return failures;
}

function findArrowEndpointTangentFailures(arrows, components) {
  const failures = [];

  for (const arrow of arrows) {
    const simplified = simplifyPolylineVertices(arrow.points);
    if (simplified.length < 2) {
      continue;
    }

    const previous = simplified[simplified.length - 2];
    const end = simplified[simplified.length - 1];
    const segmentLength = distanceBetween(previous, end);
    if (segmentLength < MIN_TANGENTIAL_ENDPOINT_SEGMENT) {
      continue;
    }

    const attachment = findRectEdgeAttachment(end, components, arrow.strokeWidth + 3);
    if (!attachment) {
      continue;
    }

    const horizontal = approximatelyEqual(previous.y, end.y);
    const vertical = approximatelyEqual(previous.x, end.x);
    const tangentToEdge = (attachment.edge === "top" || attachment.edge === "bottom")
      ? horizontal
      : vertical;
    if (!tangentToEdge) {
      continue;
    }

    failures.push({
      type: "arrow-end-tangent-to-edge",
      severity: "hard",
      objectIds: [arrow.id, attachment.component.id],
      details: {
        edge: attachment.edge,
        segmentLength,
      },
      message: `${arrow.id} reaches ${attachment.component.id} along its ${attachment.edge} edge instead of entering perpendicular to that edge`,
    });
  }

  return dedupeFailures(failures);
}

function findArrowStartTangentFailures(arrows, components) {
  const failures = [];

  for (const arrow of arrows) {
    const simplified = simplifyPolylineVertices(arrow.points);
    if (simplified.length < 2) {
      continue;
    }

    const start = simplified[0];
    const next = simplified[1];
    const segmentLength = distanceBetween(start, next);
    if (segmentLength < MIN_TANGENTIAL_ENDPOINT_SEGMENT) {
      continue;
    }

    const attachment = findRectEdgeAttachment(start, components, arrow.strokeWidth + 3);
    if (!attachment) {
      continue;
    }

    const horizontal = approximatelyEqual(start.y, next.y);
    const vertical = approximatelyEqual(start.x, next.x);
    const tangentToEdge = (attachment.edge === "top" || attachment.edge === "bottom")
      ? horizontal
      : vertical;
    if (!tangentToEdge) {
      continue;
    }

    failures.push({
      type: "arrow-start-tangent-to-edge",
      severity: "hard",
      objectIds: [arrow.id, attachment.component.id],
      details: {
        edge: attachment.edge,
        segmentLength,
      },
      message: `${arrow.id} leaves ${attachment.component.id} along its ${attachment.edge} edge instead of departing perpendicular to that edge`,
    });
  }

  return dedupeFailures(failures);
}

function findArrowRoutingSimplicityFailures(arrows, components) {
  const failures = [];
  if (components.length === 0) {
    return failures;
  }

  for (const arrow of arrows) {
    if (arrow.attrs["stroke-dasharray"]) {
      continue;
    }

    const simplified = simplifyPolylineVertices(arrow.points);
    if (!isOrthogonalPolyline(simplified)) {
      continue;
    }

    const bendCount = Math.max(0, simplified.length - 2);
    if (bendCount === 0) {
      continue;
    }

    const simplerRoute = findSimplerOrthogonalRoute(simplified, components);
    if (!simplerRoute) {
      continue;
    }

    failures.push({
      type: "arrow-unnecessary-bends",
      severity: "hard",
      objectIds: [arrow.id],
      details: {
        bendCount,
        suggestedRoute: simplerRoute.routeType,
        suggestedBends: simplerRoute.bendCount,
        currentLength: polylineLength(simplified),
        suggestedLength: polylineLength(simplerRoute.points),
      },
      message: `${arrow.id} uses ${bendCount} bends even though a clear ${simplerRoute.routeType} route is available`,
    });
  }

  return failures;
}

function findParallelEdgeHit(from, to, component) {
  if (component.kind !== "rect") {
    return null;
  }

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const left = component.bbox.x;
  const right = component.bbox.x + component.bbox.width;
  const top = component.bbox.y;
  const bottom = component.bbox.y + component.bbox.height;

  if (Math.abs(dx) < 0.001 && Math.abs(dy) >= MIN_BORDER_HUG_LENGTH) {
    const x = from.x;
    const segmentTop = Math.min(from.y, to.y);
    const segmentBottom = Math.max(from.y, to.y);
    const overlapLength = overlapLength1D(segmentTop, segmentBottom, top, bottom);
    const requiredLength = Math.max(MIN_BORDER_HUG_LENGTH, component.bbox.height * MIN_BORDER_HUG_RATIO);
    if (overlapLength < requiredLength) {
      return null;
    }

    const leftGap = left - x;
    if (leftGap >= 0 && leftGap <= MAX_BORDER_HUG_GAP) {
      return { edge: "left", gap: leftGap, overlapLength, segment: { from, to } };
    }

    const rightGap = x - right;
    if (rightGap >= 0 && rightGap <= MAX_BORDER_HUG_GAP) {
      return { edge: "right", gap: rightGap, overlapLength, segment: { from, to } };
    }
  }

  if (Math.abs(dy) < 0.001 && Math.abs(dx) >= MIN_BORDER_HUG_LENGTH) {
    const y = from.y;
    const segmentLeft = Math.min(from.x, to.x);
    const segmentRight = Math.max(from.x, to.x);
    const overlapLength = overlapLength1D(segmentLeft, segmentRight, left, right);
    const requiredLength = Math.max(MIN_BORDER_HUG_LENGTH, component.bbox.width * MIN_BORDER_HUG_RATIO);
    if (overlapLength < requiredLength) {
      return null;
    }

    const topGap = top - y;
    if (topGap >= 0 && topGap <= MAX_BORDER_HUG_GAP) {
      return { edge: "top", gap: topGap, overlapLength, segment: { from, to } };
    }

    const bottomGap = y - bottom;
    if (bottomGap >= 0 && bottomGap <= MAX_BORDER_HUG_GAP) {
      return { edge: "bottom", gap: bottomGap, overlapLength, segment: { from, to } };
    }
  }

  return null;
}

function findRectEdgeAttachment(point, components, tolerance = 6) {
  const candidates = [];

  for (const component of components) {
    if (component.kind !== "rect") {
      continue;
    }

    const edge = getRectEdgeAttachment(point, component, tolerance);
    if (!edge) {
      continue;
    }

    candidates.push({
      component,
      edge: edge.name,
      distance: edge.distance,
      area: component.bbox.width * component.bbox.height,
    });
  }

  candidates.sort((first, second) => first.area - second.area || first.distance - second.distance);
  return candidates[0] || null;
}

function findInteriorComponentAtPoint(point, components) {
  const candidates = [];

  for (const component of components) {
    if (!isEndpointSizedComponent(component)) {
      continue;
    }

    if (component.kind !== "rect") {
      continue;
    }

    if (!pointInsideShape(point, component, -2)) {
      continue;
    }

    candidates.push({
      component,
      area: component.bbox.width * component.bbox.height,
    });
  }

  candidates.sort((first, second) => first.area - second.area);
  return candidates[0]?.component || null;
}

function findNearbyEndpointComponent(point, components, maxGap, minGap = 0) {
  const candidates = [];

  for (const component of components) {
    if (!isEndpointSizedComponent(component)) {
      continue;
    }

    if (component.kind !== "rect") {
      continue;
    }

    const distance = distanceToBbox(point, component.bbox);
    if (distance <= 0 || distance > maxGap) {
      continue;
    }

    candidates.push({
      component,
      distance,
      area: component.bbox.width * component.bbox.height,
    });
  }

  candidates.sort((first, second) => first.distance - second.distance || first.area - second.area);
  const nearest = candidates[0] || null;
  if (!nearest || nearest.distance < minGap) {
    return null;
  }

  return nearest;
}

function isEndpointSizedComponent(component) {
  if (!component?.bbox || !Number.isFinite(component.bbox.width) || !Number.isFinite(component.bbox.height)) {
    return false;
  }

  return component.bbox.width * component.bbox.height <= MAX_ENDPOINT_COMPONENT_AREA;
}

function getVisualArrowStartPoint(arrow) {
  return arrow.points[0];
}

function getVisualArrowEndPoint(arrow) {
  const last = arrow.points[arrow.points.length - 1];
  if (arrow.markerEnd || arrow.hasCustomTipPoint || !Number.isFinite(arrow.arrowheadSize) || arrow.points.length < 2) {
    return last;
  }

  const previous = arrow.points[arrow.points.length - 2];
  return extendPointAlongSegment(previous, last, arrow.arrowheadSize);
}

function extendPointAlongSegment(from, to, distance) {
  const segmentLength = distanceBetween(from, to);
  if (!Number.isFinite(segmentLength) || segmentLength <= 0) {
    return to;
  }

  const scale = distance / segmentLength;
  return {
    x: to.x + (to.x - from.x) * scale,
    y: to.y + (to.y - from.y) * scale,
  };
}

function getRectEdgeAttachment(point, component, tolerance) {
  const left = component.bbox.x;
  const right = component.bbox.x + component.bbox.width;
  const top = component.bbox.y;
  const bottom = component.bbox.y + component.bbox.height;

  if (point.x < left - tolerance || point.x > right + tolerance || point.y < top - tolerance || point.y > bottom + tolerance) {
    return null;
  }

  const candidates = [
    { name: "left", distance: Math.abs(point.x - left), position: point.y, start: top, end: bottom },
    { name: "right", distance: Math.abs(point.x - right), position: point.y, start: top, end: bottom },
    { name: "top", distance: Math.abs(point.y - top), position: point.x, start: left, end: right },
    { name: "bottom", distance: Math.abs(point.y - bottom), position: point.x, start: left, end: right },
  ].filter((candidate) => candidate.distance <= tolerance && candidate.position >= candidate.start - tolerance && candidate.position <= candidate.end + tolerance)
    .sort((first, second) => first.distance - second.distance);

  if (candidates.length === 0) {
    return null;
  }

  if (candidates.length > 1 && Math.abs(candidates[1].distance - candidates[0].distance) <= 1) {
    return null;
  }

  return candidates[0];
}

function findSimplerOrthogonalRoute(points, components) {
  const start = points[0];
  const end = points[points.length - 1];
  const currentBends = Math.max(0, points.length - 2);
  const excludedComponentIds = new Set(findEndpointComponentIds(start, end, components));
  const candidates = [];

  if (approximatelyEqual(start.x, end.x) || approximatelyEqual(start.y, end.y)) {
    candidates.push({
      routeType: "straight",
      bendCount: 0,
      points: [start, end],
    });
  }

  const firstBend = { x: start.x, y: end.y };
  if (!samePoint(start, firstBend) && !samePoint(end, firstBend)) {
    candidates.push({
      routeType: "single-bend",
      bendCount: 1,
      points: [start, firstBend, end],
    });
  }

  const secondBend = { x: end.x, y: start.y };
  if (!samePoint(start, secondBend) && !samePoint(end, secondBend)) {
    candidates.push({
      routeType: "single-bend",
      bendCount: 1,
      points: [start, secondBend, end],
    });
  }

  for (const candidate of candidates) {
    if (candidate.bendCount >= currentBends) {
      continue;
    }

    if (!isOrthogonalPolyline(candidate.points)) {
      continue;
    }

    if (routeHasEndpointTangent(candidate.points, components)) {
      continue;
    }

    if (polylineHitsBlockingComponent(candidate.points, components, excludedComponentIds)) {
      continue;
    }

    return candidate;
  }

  return null;
}

function routeHasEndpointTangent(points, components) {
  if (points.length < 2) {
    return false;
  }

  const startAttachment = findRectEdgeAttachment(points[0], components, 6);
  if (startAttachment && segmentIsTangentToEdge(points[0], points[1], startAttachment.edge)) {
    return true;
  }

  const endIndex = points.length - 1;
  const endAttachment = findRectEdgeAttachment(points[endIndex], components, 6);
  if (endAttachment && segmentIsTangentToEdge(points[endIndex - 1], points[endIndex], endAttachment.edge)) {
    return true;
  }

  return false;
}

function segmentIsTangentToEdge(from, to, edge) {
  const horizontal = approximatelyEqual(from.y, to.y);
  const vertical = approximatelyEqual(from.x, to.x);
  return (edge === "top" || edge === "bottom")
    ? horizontal
    : vertical;
}

function polylineHitsBlockingComponent(points, components, excludedComponentIds) {
  for (const component of components) {
    if (excludedComponentIds.has(component.id)) {
      continue;
    }

    if (polylineCrossesShape(points, component)) {
      return true;
    }

    for (let index = 1; index < points.length - 1; index += 1) {
      if (pointInsideShape(points[index], component, -1)) {
        return true;
      }
    }
  }

  return false;
}

function findEndpointComponentIds(start, end, components) {
  const ids = [];
  for (const component of components) {
    if (pointInsideShape(start, component, 2) || pointInsideShape(end, component, 2)) {
      ids.push(component.id);
    }
  }
  return ids;
}

function simplifyPolylineVertices(points) {
  const deduped = dedupeAdjacentPoints(points);
  const simplified = [];

  for (const point of deduped) {
    if (simplified.length < 2) {
      simplified.push(point);
      continue;
    }

    const previous = simplified[simplified.length - 1];
    const beforePrevious = simplified[simplified.length - 2];
    if (areAxisCollinear(beforePrevious, previous, point)) {
      simplified[simplified.length - 1] = point;
      continue;
    }

    simplified.push(point);
  }

  return simplified;
}

function isOrthogonalPolyline(points) {
  if (points.length < 2) {
    return false;
  }

  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const horizontal = approximatelyEqual(from.y, to.y);
    const vertical = approximatelyEqual(from.x, to.x);
    if (!horizontal && !vertical) {
      return false;
    }
  }

  return true;
}

function areAxisCollinear(first, second, third) {
  return (approximatelyEqual(first.x, second.x) && approximatelyEqual(second.x, third.x))
    || (approximatelyEqual(first.y, second.y) && approximatelyEqual(second.y, third.y));
}

function samePoint(first, second) {
  return approximatelyEqual(first.x, second.x) && approximatelyEqual(first.y, second.y);
}

function approximatelyEqual(first, second, epsilon = 0.001) {
  return Math.abs(first - second) <= epsilon;
}

function getArrowSegments(arrow) {
  const segments = [];
  for (let index = 0; index < arrow.points.length - 1; index += 1) {
    const from = arrow.points[index];
    const to = arrow.points[index + 1];
    if (distanceBetween(from, to) < MIN_ARROW_OVERLAP_LENGTH) {
      continue;
    }

    segments.push({ arrowId: arrow.id, index, from, to });
  }

  return segments;
}

function findCollinearSegmentOverlap(first, second) {
  const firstDx = first.to.x - first.from.x;
  const firstDy = first.to.y - first.from.y;
  const secondDx = second.to.x - second.from.x;
  const secondDy = second.to.y - second.from.y;
  const firstHorizontal = Math.abs(firstDy) < 0.001;
  const secondHorizontal = Math.abs(secondDy) < 0.001;
  const firstVertical = Math.abs(firstDx) < 0.001;
  const secondVertical = Math.abs(secondDx) < 0.001;

  if (firstHorizontal && secondHorizontal) {
    const gap = Math.abs(first.from.y - second.from.y);
    if (gap > MAX_ARROW_OVERLAP_GAP) {
      return null;
    }

    const overlapLength = overlapLength1D(
      Math.min(first.from.x, first.to.x),
      Math.max(first.from.x, first.to.x),
      Math.min(second.from.x, second.to.x),
      Math.max(second.from.x, second.to.x),
    );
    if (overlapLength < MIN_ARROW_OVERLAP_LENGTH) {
      return null;
    }

    return { orientation: "horizontal", gap, overlapLength, first, second };
  }

  if (firstVertical && secondVertical) {
    const gap = Math.abs(first.from.x - second.from.x);
    if (gap > MAX_ARROW_OVERLAP_GAP) {
      return null;
    }

    const overlapLength = overlapLength1D(
      Math.min(first.from.y, first.to.y),
      Math.max(first.from.y, first.to.y),
      Math.min(second.from.y, second.to.y),
      Math.max(second.from.y, second.to.y),
    );
    if (overlapLength < MIN_ARROW_OVERLAP_LENGTH) {
      return null;
    }

    return { orientation: "vertical", gap, overlapLength, first, second };
  }

  return null;
}

function polylineCrossesShape(points, component) {
  for (let i = 0; i < points.length - 1; i += 1) {
    const from = points[i];
    const to = points[i + 1];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const samples = Math.max(6, Math.ceil(length / 8));

    for (let step = 1; step < samples; step += 1) {
      const t = step / samples;
      const point = {
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
      };
      if (pointInsideShape(point, component, -1)) {
        return true;
      }
    }
  }

  return false;
}

function pointInsideShape(point, component, padding = 0) {
  if (component.kind === "rect" || component.kind === "path") {
    return point.x >= component.bbox.x - padding
      && point.x <= component.bbox.x + component.bbox.width + padding
      && point.y >= component.bbox.y - padding
      && point.y <= component.bbox.y + component.bbox.height + padding;
  }

  if (component.kind === "circle") {
    const radius = component.r + padding;
    return Math.hypot(point.x - component.cx, point.y - component.cy) <= radius;
  }

  if (component.kind === "ellipse") {
    const rx = component.rx + padding;
    const ry = component.ry + padding;
    if (rx <= 0 || ry <= 0) {
      return false;
    }

    const dx = (point.x - component.cx) / rx;
    const dy = (point.y - component.cy) / ry;
    return dx * dx + dy * dy <= 1;
  }

  return false;
}

function findSegmentTextBoxHit(from, to, textBox, strokeWidth = 1) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < MIN_TEXT_ARROW_OCCLUSION_LENGTH) {
    return null;
  }

  const paddedBox = insetBbox(textBox, -Math.max(TEXT_ARROW_OCCLUSION_PADDING, strokeWidth / 2));
  const samples = Math.max(6, Math.ceil(length / 6));
  let firstHit = null;
  let lastHit = null;

  for (let step = 0; step <= samples; step += 1) {
    const ratio = step / samples;
    const point = {
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio,
    };

    if (!pointInsideBbox(point, paddedBox)) {
      continue;
    }

    if (!firstHit) {
      firstHit = { ...point };
    }
    lastHit = { ...point };
  }

  if (!firstHit || !lastHit) {
    return null;
  }

  const hitLength = Math.hypot(lastHit.x - firstHit.x, lastHit.y - firstHit.y);
  if (hitLength < MIN_TEXT_ARROW_OCCLUSION_LENGTH) {
    return null;
  }

  return { firstHit, lastHit, hitLength };
}

function pointInsideBbox(point, box) {
  return point.x >= box.x
    && point.x <= box.x + box.width
    && point.y >= box.y
    && point.y <= box.y + box.height;
}

function distanceToBbox(point, box) {
  const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.width));
  const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.height));
  return Math.hypot(dx, dy);
}

function bboxFromPoints(points) {
  const xs = points.map((point) => point.x).filter(Number.isFinite);
  const ys = points.map((point) => point.y).filter(Number.isFinite);
  if (!xs.length || !ys.length) {
    return { x: Number.NaN, y: Number.NaN, width: Number.NaN, height: Number.NaN };
  }

  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function bboxFromRectLikePath(d) {
  const start = String(d).match(/M\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*,?\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)/i);
  if (!start) {
    return null;
  }

  const xValues = [Number(start[1])];
  const yValues = [Number(start[2])];
  const horizontalMatches = String(d).matchAll(/[Hh]\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi);
  const verticalMatches = String(d).matchAll(/[Vv]\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)/gi);

  for (const match of horizontalMatches) {
    xValues.push(Number(match[1]));
  }
  for (const match of verticalMatches) {
    yValues.push(Number(match[1]));
  }

  const finiteXs = xValues.filter(Number.isFinite);
  const finiteYs = yValues.filter(Number.isFinite);
  if (finiteXs.length < 2 || finiteYs.length < 2) {
    return null;
  }

  const minX = Math.min(...finiteXs);
  const maxX = Math.max(...finiteXs);
  const minY = Math.min(...finiteYs);
  const maxY = Math.max(...finiteYs);
  if (maxX <= minX || maxY <= minY) {
    return null;
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function parsePointList(source) {
  const values = String(source).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [];
  const points = [];

  for (let index = 0; index < values.length - 1; index += 2) {
    const x = Number(values[index]);
    const y = Number(values[index + 1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      continue;
    }

    points.push({ x, y });
  }

  return dedupeAdjacentPoints(points);
}

function flattenPath(d) {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const points = [];
  let index = 0;
  let command = null;
  let current = { x: 0, y: 0 };
  let subpathStart = null;

  const nextNumber = () => {
    const token = tokens[index++];
    return token === undefined ? Number.NaN : Number(token);
  };

  while (index < tokens.length) {
    const token = tokens[index];
    if (/[a-zA-Z]/.test(token)) {
      command = token;
      index += 1;
    } else if (!command) {
      break;
    }

    switch (command) {
      case "M":
      case "m": {
        const relative = command === "m";
        const x = nextNumber();
        const y = nextNumber();
        current = makePoint(x, y, current, relative);
        subpathStart = { ...current };
        points.push({ ...current });
        command = relative ? "l" : "L";
        break;
      }
      case "L":
      case "l": {
        const relative = command === "l";
        const x = nextNumber();
        const y = nextNumber();
        current = makePoint(x, y, current, relative);
        points.push({ ...current });
        break;
      }
      case "H":
      case "h": {
        const value = nextNumber();
        current = {
          x: command === "h" ? current.x + value : value,
          y: current.y,
        };
        points.push({ ...current });
        break;
      }
      case "V":
      case "v": {
        const value = nextNumber();
        current = {
          x: current.x,
          y: command === "v" ? current.y + value : value,
        };
        points.push({ ...current });
        break;
      }
      case "Q":
      case "q": {
        const relative = command === "q";
        const control = makePoint(nextNumber(), nextNumber(), current, relative);
        const end = makePoint(nextNumber(), nextNumber(), current, relative);
        appendQuadraticPoints(points, current, control, end);
        current = end;
        break;
      }
      case "C":
      case "c": {
        const relative = command === "c";
        const control1 = makePoint(nextNumber(), nextNumber(), current, relative);
        const control2 = makePoint(nextNumber(), nextNumber(), current, relative);
        const end = makePoint(nextNumber(), nextNumber(), current, relative);
        appendCubicPoints(points, current, control1, control2, end);
        current = end;
        break;
      }
      case "Z":
      case "z": {
        if (subpathStart) {
          current = { ...subpathStart };
          points.push({ ...current });
        }
        break;
      }
      default: {
        return points;
      }
    }
  }

  return dedupeAdjacentPoints(points);
}

function makePoint(x, y, current, relative) {
  return {
    x: relative ? current.x + x : x,
    y: relative ? current.y + y : y,
  };
}

function appendQuadraticPoints(target, start, control, end) {
  for (let step = 1; step <= 12; step += 1) {
    const t = step / 12;
    const inv = 1 - t;
    target.push({
      x: inv * inv * start.x + 2 * inv * t * control.x + t * t * end.x,
      y: inv * inv * start.y + 2 * inv * t * control.y + t * t * end.y,
    });
  }
}

function appendCubicPoints(target, start, control1, control2, end) {
  for (let step = 1; step <= 16; step += 1) {
    const t = step / 16;
    const inv = 1 - t;
    target.push({
      x: inv ** 3 * start.x
        + 3 * inv ** 2 * t * control1.x
        + 3 * inv * t ** 2 * control2.x
        + t ** 3 * end.x,
      y: inv ** 3 * start.y
        + 3 * inv ** 2 * t * control1.y
        + 3 * inv * t ** 2 * control2.y
        + t ** 3 * end.y,
    });
  }
}

function dedupeAdjacentPoints(points) {
  return points.filter((point, index) => {
    if (index === 0) {
      return true;
    }

    const previous = points[index - 1];
    return previous.x !== point.x || previous.y !== point.y;
  });
}

function parseLength(value, fallback = Number.NaN) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  const match = String(value).match(/-?\d*\.?\d+(?:e[-+]?\d+)?/i);
  return match ? Number(match[0]) : fallback;
}

function intersectBbox(first, second) {
  const x1 = Math.max(first.x, second.x);
  const y1 = Math.max(first.y, second.y);
  const x2 = Math.min(first.x + first.width, second.x + second.width);
  const y2 = Math.min(first.y + first.height, second.y + second.height);

  if (x2 <= x1 || y2 <= y1) {
    return null;
  }

  return {
    x: x1,
    y: y1,
    width: x2 - x1,
    height: y2 - y1,
  };
}

function bboxContains(outer, inner, margin = 0) {
  return inner.x >= outer.x + margin
    && inner.y >= outer.y + margin
    && inner.x + inner.width <= outer.x + outer.width - margin
    && inner.y + inner.height <= outer.y + outer.height - margin;
}

function insetBbox(box, inset) {
  return {
    x: box.x + inset,
    y: box.y + inset,
    width: box.width - inset * 2,
    height: box.height - inset * 2,
  };
}

function isFiniteBox(box) {
  return Number.isFinite(box.x)
    && Number.isFinite(box.y)
    && Number.isFinite(box.width)
    && Number.isFinite(box.height);
}

function printHumanReport(report) {
  console.log(`SVG hard-check report for ${report.file}`);
  if (report.source.type === "inline-svg-from-html") {
    const labelText = report.source.selectedLabel ? ` (${report.source.selectedLabel})` : "";
    console.log(`Selected inline SVG: #${report.source.selectedIndex}/${report.source.totalSvgs}${labelText}`);
  }
  console.log(`Canvas: ${report.canvas.width} x ${report.canvas.height}`);
  console.log(`Components: ${report.summary.componentCount}`);
  console.log(`Arrows: ${report.summary.arrowCount}`);
  console.log(`Failures: ${report.summary.failureCount}`);

  if (report.failures.length === 0) {
    console.log("No hard failures found.");
    return;
  }

  for (const failure of report.failures) {
    console.log(`- [${failure.type}] ${failure.message}`);
    if (failure.repairHint) {
      console.log(`  hint: ${failure.repairHint}`);
    }
  }
}

function attachRepairHints(failures) {
  return failures.map((failure) => {
    const repairHint = getRepairHint(failure);
    if (!repairHint) {
      return failure;
    }

    return {
      ...failure,
      repairHint,
    };
  });
}

function getRepairHint(failure) {
  switch (failure.type) {
    case "canvas-overflow":
      return "Move the overflowing component back inside the canvas bounds or enlarge the SVG budget before the next review round.";
    case "component-overlap":
      return "Separate the overlapping components so their bounding boxes no longer intersect; preserve at least one clear gap between them.";
    case "text-overflows-component":
      return "Reduce the text length, split it into shorter lines, increase the host box size, or lower the font size so the text stays inside the component padding.";
    case "projector-small-text":
      return `Raise this label to at least ${MIN_PRESENTATION_FONT_SIZE}px, or simplify/split surrounding content so the larger text fits without clipping.`;
    case "text-overlaps-component":
      return "Move the text label into clear whitespace or resize/reposition the neighboring block so the text bounding box no longer intersects another component.";
    case "arrow-overlaps-text":
      return "Reroute the connector through a separate lane or move the label outside the shaft corridor so no arrow segment passes through the text bounds.";
    case "arrow-through-component":
      return "Reroute the arrow around the blocking component and reconnect from edge midpoints instead of cutting through the module interior.";
    case "arrow-hugs-component-border": {
      const edge = failure.details?.edge || "target";
      return `Offset the parallel segment away from the ${edge} edge by roughly 12 to 16 px, or shorten the parallel run so it no longer reads as border-hugging.`;
    }
    case "arrow-shaft-overlap": {
      const orientation = failure.details?.orientation || "parallel";
      const overlapLength = Math.ceil(failure.details?.overlapLength || MIN_ARROW_OVERLAP_LENGTH);
      return `Separate the ${orientation} arrow shafts into independent lanes, or reroute one connector so the shared collinear run is below ${MIN_ARROW_OVERLAP_LENGTH} px; current overlap is about ${overlapLength} px.`;
    }
    case "arrowhead-too-close-to-bend": {
      const side = failure.details?.side === "start" ? "start" : "end";
      const requiredClearance = Math.ceil(failure.details?.requiredClearance || MIN_ARROW_SHAFT_FALLBACK);
      return `Extend the ${side} straight segment so the last bend stays at least ${requiredClearance} px away from the arrowhead.`;
    }
    case "arrow-too-short-for-head": {
      const visibleShaftLength = Math.max(0, failure.details?.visibleShaftLength || 0);
      const minimumVisibleShaft = Math.ceil(failure.details?.minimumVisibleShaft || MIN_VISIBLE_SHAFT_LENGTH);
      const requiredMinimumLength = Math.ceil(failure.details?.requiredMinimumLength || minimumVisibleShaft);
      const extraVisibleShaft = Math.max(1, minimumVisibleShaft - Math.ceil(visibleShaftLength));
      return `Increase the visible shaft by at least ${extraVisibleShaft} px so the arrow keeps about ${minimumVisibleShaft} px of clear shaft (minimum total length ${requiredMinimumLength} px), or move the connected modules farther apart.`;
    }
    case "arrow-start-inside-component":
      return "Move the arrow start to the source component edge or to an external lane; do not begin the shaft inside the box fill.";
    case "arrow-floating-start-near-component":
      return "Snap the arrow shaft start to the source component border, or move it farther onto a deliberate external lane; do not leave a small ambiguous gap near the source box.";
    case "arrow-end-inside-component":
      return "Move the arrow tip to the target component border, or stop outside with a deliberate connector gap; do not place the endpoint inside the target box.";
    case "arrow-floating-endpoint-near-component":
      return "Snap the arrowhead to the intended component edge, or reroute it to a clearly labeled external lane so the target is not ambiguous.";
    case "arrowhead-too-small-for-presentation": {
      const minimumArrowheadSize = Math.ceil(failure.details?.minimumArrowheadSize || MIN_PRESENTATION_ARROWHEAD_SIZE);
      return `Increase this arrowhead to at least ${minimumArrowheadSize} px and keep the shaft width visually balanced with the head.`;
    }
    case "inconsistent-arrowhead-size": {
      const minArrowheadSize = Math.round(failure.details?.minArrowheadSize || 0);
      const maxArrowheadSize = Math.round(failure.details?.maxArrowheadSize || 0);
      return `Use a shared arrowhead size for arrows with the same stroke/color style; current range is about ${minArrowheadSize}-${maxArrowheadSize} px.`;
    }
    case "arrow-end-tangent-to-edge": {
      const edge = failure.details?.edge || "target";
      return `Reconnect to the ${edge} edge with the final segment perpendicular to that edge; remove the tangential slide along the border before the endpoint.`;
    }
    case "arrow-start-tangent-to-edge": {
      const edge = failure.details?.edge || "source";
      return `Depart from the ${edge} edge with the first segment perpendicular to that edge; move the first bend outside the box so the connector does not read as part of the border.`;
    }
    case "bidirectional-arrowhead-direction": {
      const markerId = failure.details?.markerId || "marker";
      return `Use orient="auto-start-reverse" for ${markerId}, or provide a dedicated mirrored start marker, so the bidirectional arrow renders as <---> rather than <---< or >--->.`;
    }
    case "bidirectional-arrow-detached-end": {
      const detachedSides = failure.details?.detachedSides || [];
      if (detachedSides.length === 2) {
        return "Snap both arrowheads to real module edges, or replace the double-headed connector with a legend-style annotation instead of a process edge.";
      }

      return `Snap the ${detachedSides[0]} arrowhead to a real module edge; if only one direction is semantically needed, replace this with a single-headed arrow.`;
    }
    case "arrow-unnecessary-bends": {
      const suggestedRoute = failure.details?.suggestedRoute || "simpler";
      return `Replace this route with the available ${suggestedRoute} path and remove redundant bends that do not avoid a real obstacle.`;
    }
    default:
      return null;
  }
}

function overlapLength1D(startA, endA, startB, endB) {
  return Math.max(0, Math.min(endA, endB) - Math.max(startA, startB));
}

function getArrowheadThreshold(marker, strokeWidth = 1) {
  if (!marker) {
    return MIN_ARROW_SHAFT_FALLBACK;
  }

  const markerSpan = Math.max(marker.refX || 0, marker.markerWidth || 0, marker.markerHeight || 0);
  return Math.max(MIN_ARROW_SHAFT_FALLBACK, markerSpan + strokeWidth + ARROWHEAD_CLEARANCE_PADDING);
}

function polylineLength(points) {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    total += distanceBetween(points[index], points[index + 1]);
  }
  return total;
}

function distanceBetween(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function extractMarkerId(value) {
  if (!value) {
    return null;
  }

  const match = String(value).match(/url\(#([^\)]+)\)/i);
  return match ? match[1] : null;
}

function dedupeFailures(failures) {
  const seen = new Set();
  return failures.filter((failure) => {
    const key = JSON.stringify([failure.type, failure.objectIds, failure.details?.edge, failure.details?.segment?.from, failure.details?.segment?.to]);
    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}
