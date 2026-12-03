import { minimumCalloutBox } from "./callout.js";
import { measurementKind } from "./measurement.js";

export const pointerTolerance = 7;
export const clamp = (value) => Math.min(1, Math.max(0, value));

function bounds(points) {
  let [[left, top]] = points;
  let right = left;
  let bottom = top;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
}

export function selectionHandles({ kind, points, textAnchor }) {
  if (textAnchor) return [];
  const last = Math.max(1, points.length - 1);
  let corners;
  switch (kind) {
    case "Chamada":
      corners = [[0, 0], [1, 1], [1, 2], [2, 1], [2, 2]];
      break;
    case "Seta":
    case measurementKind:
      corners = [[0, 0], [last, last]];
      break;
    case "Retângulo":
    case "Destaque":
    case "Nuvem":
      corners = [[0, 0], [last, 0], [0, last], [last, last]];
      break;
    default:
      return [];
  }
  return corners.map(([xIndex, yIndex]) => ({
    xIndex,
    yIndex,
    calloutBox: kind === "Chamada" && xIndex !== 0,
    point: [(points[xIndex] ?? points[0])[0], (points[yIndex] ?? points[0])[1]],
  }));
}

export function handleAt(handles, [x, y], width, height) {
  let closest = null;
  let distance = pointerTolerance;
  for (const handle of handles) {
    const [hx, hy] = handle.point;
    const offset = Math.hypot((x - hx) * width, (y - hy) * height);
    // If the anchor and a box corner touch, the anchor handle stays reachable.
    if (offset <= distance && (offset < distance || !closest || !handle.calloutBox)) {
      closest = handle;
      distance = offset;
    }
  }
  return closest;
}

export function adjustedPoints(points, [dx, dy], handle, { kind, width = 1, height = 1 } = {}) {
  if (handle) {
    const { xIndex, yIndex, point: [x, y] } = handle;
    let nextX = clamp(x + dx);
    let nextY = clamp(y + dy);
    if (handle.calloutBox) {
      const [, [left, top], [right, bottom]] = points;
      const [minX, minY] = minimumCalloutBox(width, height);
      // Older revisions may already have smaller boxes. Do not change them
      // just by opening or moving them, but do not let resizing shrink further.
      const gapX = Math.min(minX, right - left);
      const gapY = Math.min(minY, bottom - top);
      nextX = xIndex === 1 ? Math.min(nextX, right - gapX) : Math.max(nextX, left + gapX);
      nextY = yIndex === 1 ? Math.min(nextY, bottom - gapY) : Math.max(nextY, top + gapY);
    }
    if (nextX === x && nextY === y) return points;
    const adjusted = points.map(([px, py]) => [px, py]);
    if (adjusted.length === 1) adjusted.push([...points[0]]);
    adjusted[xIndex][0] = nextX;
    adjusted[yIndex][1] = nextY;
    return adjusted;
  }

  const first = kind === "Chamada" ? 1 : 0;
  const { left, top, right, bottom } = bounds(first ? points.slice(first) : points);
  const moveX = Math.max(-left, Math.min(1 - right, dx));
  const moveY = Math.max(-top, Math.min(1 - bottom, dy));
  if (moveX === 0 && moveY === 0) return points;
  return points.map(([x, y], index) =>
    index < first ? points[index] : [clamp(x + moveX), clamp(y + moveY)],
  );
}

export function paintSelection(ctx, mark, width, height, active = true) {
  ctx.save();
  ctx.scale(ctx.canvas.width / width, ctx.canvas.height / height);
  if (!active) ctx.globalAlpha = 0.55;
  ctx.beginPath();
  if (mark.textAnchor) {
    for (const [left, top, right, bottom] of mark.textAnchor.rects) {
      ctx.rect(left * width, top * height, (right - left) * width, (bottom - top) * height);
    }
  } else if (mark.kind === "Seta" || mark.kind === measurementKind) {
    const [x, y] = mark.points[0];
    const [ex, ey] = mark.points.at(-1);
    ctx.moveTo(x * width, y * height);
    ctx.lineTo(ex * width, ey * height);
  } else {
    let points = mark.points;
    if (mark.kind === "Chamada") points = mark.points.slice(1);
    else if (mark.kind === "Nota") points = [mark.points[0]];
    else if (mark.kind !== "Caneta") points = [mark.points[0], mark.points.at(-1)];
    const { left, top, right, bottom } = bounds(points);
    const padding = mark.kind === "Caneta" || mark.kind === "Nota" ? 5 : 0;
    ctx.rect(
      left * width - padding,
      top * height - padding,
      (right - left) * width + 2 * padding,
      (bottom - top) * height + 2 * padding,
    );
  }
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = "white";
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#155bbd";
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "white";
  for (const { point: [x, y] } of active ? selectionHandles(mark) : []) {
    ctx.beginPath();
    ctx.arc(x * width, y * height, 4, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
