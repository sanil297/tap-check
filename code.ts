// Tap Check — Touch Target Validator
// code.ts

figma.showUI(__html__, { width: 380, height: 580, title: "Tap Check" });

// ─── Constants ────────────────────────────────────────────────────────────────

const OVERLAY_TAG = "tap-check-overlay";

const NAME_KEYWORDS = [
  "button", "btn", "click", "clickable", "chip", "tab", "input", "field",
  "toggle", "switch", "checkbox", "radio", "menu", "nav", "navigation",
  "fab", "card", "slider", "link", "interaction"
];

const M3_COMPONENTS = [
  "button", "filled button", "outlined button", "text button", "elevated button",
  "filled tonal button", "icon button", "fab", "floating action button",
  "small fab", "large fab", "extended fab", "chip", "assist chip",
  "filter chip", "input chip", "suggestion chip", "tab", "navigation bar",
  "navigation rail", "navigation drawer", "menu item", "list item",
  "segmented button", "checkbox", "radio button", "switch", "slider",
  "text field", "search bar", "search view", "card", "clickable card"
];

const SCANNABLE_TYPES = new Set(["FRAME", "COMPONENT", "INSTANCE", "RECTANGLE"]);
const SKIP_TYPES = new Set(["VECTOR", "GROUP", "LINE", "BOOLEAN_OPERATION", "STAR", "POLYGON", "TEXT"]);

// ─── Types ────────────────────────────────────────────────────────────────────

type Status = "PASS" | "WARNING" | "FAIL";

interface ScanResult {
  id: string;
  name: string;
  width: number;
  height: number;
  status: Status;
  recommendation: string;
}

// ─── Detection ────────────────────────────────────────────────────────────────

function isInteractive(node: SceneNode): boolean {
  const lower = node.name.toLowerCase().trim();
  for (const comp of M3_COMPONENTS) {
    if (lower === comp || lower.includes(comp)) return true;
  }
  for (const kw of NAME_KEYWORDS) {
    if (lower.includes(kw)) return true;
  }
  return false;
}

// ─── Validation ───────────────────────────────────────────────────────────────

function validate(w: number, h: number, min: number): Status {
  // PASS: BOTH dimensions must meet the minimum
  if (w >= min && h >= min) return "PASS";
  // FAIL: either dimension is below 32px
  if (w < 32   || h < 32)   return "FAIL";
  // WARNING: at least one dimension is below min, but both are >= 32
  return "WARNING";
}

function recommend(w: number, h: number, min: number): string {
  if (w >= min && h >= min) return "Touch target meets guidelines ✓";
  if (w >= min && h < min)  return `Add ${min - h}px vertical padding`;
  if (h >= min && w < min)  return `Increase width by ${min - w}px`;
  return `Increase touch area to ${min}×${min}`;
}

// ─── Recursive Scanner ────────────────────────────────────────────────────────

function scanNode(node: SceneNode, min: number, results: ScanResult[]): void {
  // Skip hidden layers — also skips all children inside hidden parents
  if (!node.visible)               return;
  if (SKIP_TYPES.has(node.type))   return;
  if (!SCANNABLE_TYPES.has(node.type)) return;

  const n = node as FrameNode | ComponentNode | InstanceNode | RectangleNode;
  const w = Math.round(n.width);
  const h = Math.round(n.height);

  if (isInteractive(node)) {
    results.push({ id: node.id, name: node.name, width: w, height: h,
      status: validate(w, h, min), recommendation: recommend(w, h, min) });
    return; // stop — do not scan children of interactive layers
  }

  if ("children" in node) {
    for (const child of (node as FrameNode).children) {
      scanNode(child, min, results);
    }
  }
}

// ─── Overlay Management ───────────────────────────────────────────────────────

// Identified by name prefix — avoids iterating pluginData on every node
function removeExistingOverlays(): void {
  const toRemove = figma.currentPage.findChildren(
    n => n.name.startsWith("[TapCheck]")
  );
  for (const node of toRemove) node.remove();
}

const STATUS_COLORS: Record<Status, { r: number; g: number; b: number }> = {
  PASS:    { r: 0.18, g: 0.80, b: 0.44 },
  WARNING: { r: 1.00, g: 0.75, b: 0.00 },
  FAIL:    { r: 0.94, g: 0.27, b: 0.27 },
};

// documentAccess: dynamic-page requires the Async variant
async function createOverlay(nodeId: string, status: Status): Promise<void> {
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node || node.type === "DOCUMENT" || node.type === "PAGE") return;

  const sceneNode = node as SceneNode;
  const box = (sceneNode as FrameNode).absoluteBoundingBox;
  if (!box) return;

  const color = STATUS_COLORS[status];
  const overlay = figma.createFrame();
  overlay.name         = `[TapCheck] ${sceneNode.name}`;
  overlay.x            = box.x;
  overlay.y            = box.y;
  overlay.resize(Math.max(box.width, 1), Math.max(box.height, 1));
  overlay.fills        = [{ type: "SOLID", color, opacity: 0.18 }];
  overlay.strokes      = [{ type: "SOLID", color }];
  overlay.strokeWeight = 2;
  overlay.strokeAlign  = "OUTSIDE";
  overlay.cornerRadius = 4;
  overlay.locked       = false;
  figma.currentPage.appendChild(overlay);
}

// ─── Main Scan ────────────────────────────────────────────────────────────────

async function runScan(platform: "android" | "ios", heatmap: boolean): Promise<void> {
  const selection = figma.currentPage.selection;
  if (selection.length === 0) {
    figma.ui.postMessage({ type: "error", message: "Select at least one frame or component to scan." });
    return;
  }

  const min = platform === "android" ? 48 : 44;
  const results: ScanResult[] = [];
  for (const node of selection) scanNode(node, min, results);

  removeExistingOverlays();
  if (heatmap) {
    for (const r of results) await createOverlay(r.id, r.status);
  }

  figma.ui.postMessage({ type: "results", results });
}

// ─── Message Handler ──────────────────────────────────────────────────────────

figma.ui.onmessage = async (msg) => {
  switch (msg.type) {

    case "scan":
      await runScan(msg.platform as "android" | "ios", msg.heatmap as boolean);
      break;

    // FIX: getNodeByIdAsync required when documentAccess is dynamic-page
    case "show-layer": {
      const node = await figma.getNodeByIdAsync(msg.id as string);
      if (node && node.type !== "DOCUMENT" && node.type !== "PAGE") {
        const s = node as SceneNode;
        figma.currentPage.selection = [s];
        figma.viewport.scrollAndZoomIntoView([s]);
      }
      break;
    }

    case "highlight": {
      removeExistingOverlays();
      await createOverlay(msg.id as string, msg.status as Status);
      break;
    }

    case "clear-overlays":
      removeExistingOverlays();
      break;
  }
};