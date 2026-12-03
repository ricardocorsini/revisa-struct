import { validTextAnchor } from "./text-anchor.js";
import { wrapCalloutText } from "./callout.js";
import { formatMeasurement, measurementKind, validCalibrations, validMeasuredMark } from "./measurement.js";
import { validReference } from "./finding-references.js";
import { validAttribution, validConversationReply, validIntervention, validUtcDate } from "./authorship.js";
import { customFieldDefinitions, validCustomFieldValues } from "./custom-fields.js";

export const kinds = [
  "Nota",
  "Seta",
  "Chamada",
  "Retângulo",
  "Destaque",
  "Nuvem",
  "Caneta",
  measurementKind,
];
export const statuses = ["Aberto", "Respondido", "Verificado"];
const legacyMagic = "REVISA01";
const modelMagic = "REVISA02";
const textMagic = "REVISA03";
const referenceMagic = "REVISA04";
const authorshipMagic = "REVISA05";
const evidenceMagic = "REVISA06";
const extendedMagic = "REVISA07";
const magicLength = modelMagic.length;
const headerSize = 12;
const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });

export function createReview(name) {
  return {
    name,
    lastFindingId: 0,
    lastMarkId: 0,
    findings: [],
    marks: [],
  };
}

const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const validCounter = (value) => Number.isSafeInteger(value) && value >= 0;
export const calloutTextLimit = 250;

export function defaultStyle(kind) {
  const color =
    kind === "Destaque" ? "#ffc000" : kind === "Nota" ? "#a72e1b" :
      kind === measurementKind ? "#175a69" : "#c53418";
  return { color, width: 2.1, opacity: kind === "Destaque" ? 0.32 : 1 };
}

export function validStyle(style) {
  return (
    typeof style?.color === "string" &&
    /^#[0-9a-f]{6}$/i.test(style.color) &&
    Number.isFinite(style.width) &&
    style.width >= 0.5 &&
    style.width <= 12 &&
    Number.isFinite(style.opacity) &&
    style.opacity >= 0.05 &&
    style.opacity <= 1
  );
}

export function validCalloutBox(points) {
  return (
    points.length === 3 &&
    points[2][0] > points[1][0] &&
    points[2][1] > points[1][1]
  );
}

export function appendMarks(
  review,
  page,
  marks,
  target,
  { author = "", comment = "", createdAt } = {},
) {
  if (!marks.length)
    throw Error("O lançamento precisa de pelo menos uma marca.");
  const newFinding = target === "new";
  const findingId = newFinding ? review.lastFindingId + 1 : target;
  const lastMarkId = review.lastMarkId + marks.length;
  if (
    !Number.isSafeInteger(lastMarkId) ||
    (findingId !== null && !positiveInteger(findingId))
  )
    throw Error(
      "A revisão atingiu o limite de numeração de marcas ou apontamentos.",
    );
  let finding = null;
  if (newFinding) {
    finding = {
      id: findingId,
      page,
      author,
      ...(createdAt !== undefined && { createdAt }),
      comment,
      reply: "",
      status: "Aberto",
    };
  } else if (findingId !== null) {
    finding = review.findings.find((item) => item.id === findingId);
    if (!finding)
      throw Error("Selecione um apontamento para vincular as marcas.");
  }
  const created = marks.map((mark, index) => ({
    ...mark,
    id: review.lastMarkId + index + 1,
    page,
    findingId,
    ...(createdAt !== undefined && { author, createdAt }),
  }));
  if (newFinding) {
    review.findings.push(finding);
    review.lastFindingId = findingId;
  }
  review.marks.push(...created);
  review.lastMarkId = lastMarkId;
  return finding;
}

export function validateReview(review) {
  if (
    typeof review?.name !== "string" ||
    !Array.isArray(review.findings) ||
    !Array.isArray(review.marks)
  )
    throw Error("Documento de revisão inválido.");
  if (!validCounter(review.lastFindingId) || !validCounter(review.lastMarkId))
    throw Error("Numeração da revisão inválida.");

  const definitions = customFieldDefinitions(review.customFields, review.lastCustomFieldId);
  const findingIds = new Set();
  for (const finding of review.findings) {
    if (
      !positiveInteger(finding?.id) ||
      finding.id > review.lastFindingId ||
      findingIds.has(finding.id)
    )
      throw Error("Número de apontamento inválido ou repetido na revisão.");
    if (
      !positiveInteger(finding.page) ||
      !statuses.includes(finding.status) ||
      !["author", "comment", "reply"].every(
        (key) => typeof finding[key] === "string",
      )
    )
      throw Error("Dados inválidos no apontamento " + ref(finding.id) + ".");
    if ((finding.createdAt !== undefined && !validUtcDate(finding.createdAt)) ||
        (finding.replyAttribution !== undefined &&
          (!finding.reply.trim() || !validAttribution(finding.replyAttribution))) ||
        (finding.replyHistory !== undefined && (!Array.isArray(finding.replyHistory) ||
          !finding.replyHistory.length || !finding.replyHistory.every(validConversationReply))) ||
        (finding.events !== undefined && (!Array.isArray(finding.events) ||
          !finding.events.every((event) => validIntervention(event, statuses))))) {
      throw Error("Dados de autoria inválidos no apontamento " + ref(finding.id) + ".");
    }
    if (finding.references !== undefined &&
        (!Array.isArray(finding.references) || !finding.references.every((reference) => validReference(reference)))) {
      throw Error("Referência interna inválida no apontamento " + ref(finding.id) + ".");
    }
    if (!validCustomFieldValues(finding.fieldValues, definitions))
      throw Error("Valor de campo personalizado inválido no apontamento " + ref(finding.id) + ".");
    findingIds.add(finding.id);
  }

  const calibrations = review.measurementCalibrations === undefined ? [] : review.measurementCalibrations;
  if (!validCalibrations(calibrations)) throw Error("Calibração de distância inválida na revisão.");
  const calibrationById = new Map(calibrations.map((calibration) => [calibration.id, calibration]));
  const markIds = new Set();
  for (const mark of review.marks) {
    if (
      !positiveInteger(mark?.id) ||
      mark.id > review.lastMarkId ||
      markIds.has(mark.id)
    )
      throw Error("Identificador de marca inválido ou repetido na revisão.");
    if (
      !positiveInteger(mark.page) ||
      !kinds.includes(mark.kind) ||
      !Array.isArray(mark.points) ||
      mark.points.length < 1 ||
      !mark.points.every(
        (point) =>
          Array.isArray(point) &&
          point.length === 2 &&
          point.every(
            (coord) => Number.isFinite(coord) && coord >= 0 && coord <= 1,
          ),
      )
    )
      throw Error(
        "Página, ferramenta ou coordenadas inválidas na marca " + mark.id + ".",
      );
    if (mark.findingId !== null && !findingIds.has(mark.findingId))
      throw Error(
        "A marca " + mark.id + " faz referência a um apontamento inexistente.",
      );
    if (mark.style !== undefined && !validStyle(mark.style))
      throw Error("Aparência inválida na marca " + mark.id + ".");
    if ((mark.author !== undefined && typeof mark.author !== "string") ||
        (mark.createdAt !== undefined && !validUtcDate(mark.createdAt))) {
      throw Error("Dados de autoria inválidos na marca " + mark.id + ".");
    }
    if (
      mark.kind === "Chamada" &&
      (!validCalloutBox(mark.points) ||
        typeof mark.text !== "string" ||
        mark.text.length > calloutTextLimit)
    )
      throw Error("Caixa ou texto inválido na chamada " + mark.id + ".");
    if (
      mark.textAnchor !== undefined &&
      (mark.kind !== "Destaque" || !validTextAnchor(mark.textAnchor))
    )
      throw Error("Destaque de texto inválido na marca " + mark.id + ".");
    if (!validMeasuredMark(mark, calibrationById.get(mark.measurement?.calibrationId)))
      throw Error("Calibração ou comprimento inválido na marca " + mark.id + ".");
    markIds.add(mark.id);
  }
}

function migrateLegacy(legacy) {
  if (!Array.isArray(legacy?.items))
    throw Error("Documento de revisão inválido.");
  const review = createReview(legacy.name);
  for (const item of legacy.items) {
    if (!positiveInteger(item?.id))
      throw Error("Número de apontamento inválido na revisão.");
    const { id, page, author, comment, reply, status, kind, points } = item;
    review.findings.push({ id, page, author, comment, reply, status });
    review.marks.push({ id, page, kind, points, findingId: id });
    review.lastFindingId = Math.max(review.lastFindingId, id);
  }
  review.lastMarkId = review.lastFindingId;
  return review;
}

export function pack(pdf, review) {
  validateReview(review);
  const meta = encode.encode(JSON.stringify(review));
  const header = new Uint8Array(headerSize);
  const hasAuthorship = review.findings.some(({ createdAt, replyAttribution, events }) =>
    createdAt || replyAttribution || events?.length) ||
    review.marks.some(({ author, createdAt }) => author !== undefined || createdAt !== undefined);
  const needsVersion6 = review.findings.some(({ events, replyHistory }) =>
    replyHistory || events?.some(({ evidence }) => evidence));
  const needsVersion7 = review.lastCustomFieldId !== undefined || review.measurementCalibrations !== undefined;
  const version = needsVersion7 ? extendedMagic : needsVersion6 ? evidenceMagic : hasAuthorship ? authorshipMagic :
    review.findings.some(({ references }) => references?.length)
    ? referenceMagic
    : review.marks.some(({ textAnchor }) => textAnchor) ? textMagic : modelMagic;
  header.set(encode.encode(version));
  new DataView(header.buffer).setUint32(magicLength, meta.length);
  return new Blob([header, meta, pdf], {
    type: "application/octet-stream",
  });
}

export function unpack(bytes) {
  if (bytes.length < headerSize) throw Error("Revisão incompleta.");
  const version = String.fromCharCode(...bytes.subarray(0, magicLength));
  if (![legacyMagic, modelMagic, textMagic, referenceMagic, authorshipMagic, evidenceMagic, extendedMagic].includes(version))
    throw Error("Versão de arquivo .revisa desconhecida.");
  const header = new DataView(bytes.buffer, bytes.byteOffset, headerSize);
  const end = headerSize + header.getUint32(magicLength);
  if (end >= bytes.length) throw Error("Revisão incompleta.");
  let metadata;
  try {
    metadata = JSON.parse(decode.decode(bytes.subarray(headerSize, end)));
  } catch {
    throw Error("Metadados da revisão inválidos.");
  }
  const review = version === legacyMagic ? migrateLegacy(metadata) : metadata;
  validateReview(review);
  return { review, pdf: bytes.slice(end) };
}
export function ref(id) {
  return "R-" + String(id).padStart(2, "0");
}

function traceArrow(ctx, x, y, ex, ey, unit) {
  const angle = Math.atan2(ey - y, ex - x);
  ctx.moveTo(x, y);
  ctx.lineTo(ex, ey);
  for (const offset of [-0.48, 0.48]) {
    ctx.moveTo(ex, ey);
    ctx.lineTo(
      ex - 12 * unit * Math.cos(angle + offset),
      ey - 12 * unit * Math.sin(angle + offset),
    );
  }
}

function traceCalloutArrow(ctx, points, unit) {
  const [[x, y], [left, top], [right, bottom]] = points;
  const nearX = Math.max(left, Math.min(right, x));
  const nearY = Math.max(top, Math.min(bottom, y));
  if (nearX !== x || nearY !== y)
    traceArrow(ctx, nearX, nearY, x, y, unit);
}

function paintCallout(ctx, points, text, unit, textUnit, label) {
  const [, [left, top], [right, bottom]] = points;
  ctx.beginPath();
  traceCalloutArrow(ctx, points, unit);
  ctx.stroke();
  const width = right - left,
    height = bottom - top;
  const padding = Math.min(6 * textUnit, width / 8, height / 8);
  const inset = label?.y === top ? Math.min(label.height, height / 3) : 0;
  const availableWidth = width - 2 * padding;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#fffdf8";
  ctx.fillRect(left, top, width, height);
  ctx.restore();
  ctx.strokeRect(left, top, width, height);
  ctx.save();
  const preferredSize = 12 * textUnit;
  ctx.font = preferredSize + "px sans-serif";
  const lines = wrapCalloutText(text, availableWidth, (line) => ctx.measureText(line).width);
  const size = Math.min(
    preferredSize,
    (height - 2 * padding - inset) / (lines.length * 1.2),
  );
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();
  ctx.font = size + "px sans-serif";
  ctx.fillStyle = "#28251f";
  ctx.textBaseline = "top";
  ctx.globalAlpha = 1;
  lines.forEach((line, index) =>
    ctx.fillText(
      line,
      left + padding,
      top + inset + padding + index * size * 1.2,
      availableWidth,
    ),
  );
  ctx.restore();
}

function traceMark(ctx, mark, points, unit, width, height) {
  ctx.beginPath();
  if (mark.textAnchor) {
    for (const [left, top, right, bottom] of mark.textAnchor.rects) {
      ctx.rect(left * width, top * height, (right - left) * width, (bottom - top) * height);
    }
    return;
  }
  const [x, y] = points[0];
  const [ex, ey] = points.at(-1);
  switch (mark.kind) {
    case "Destaque":
    case "Retângulo":
      ctx.rect(x, y, ex - x, ey - y);
      break;
    case "Nuvem": {
      const left = Math.min(x, ex),
        top = Math.min(y, ey);
      const w = Math.abs(x - ex),
        h = Math.abs(y - ey);
      ctx.moveTo(left, top);
      for (const [sx, sy, dx, dy] of [
        [left, top, w, 0],
        [left + w, top, 0, h],
        [left + w, top + h, -w, 0],
        [left, top + h, 0, -h],
      ]) {
        const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (15 * unit)));
        for (let i = 0; i < steps; i++) {
          const mid = (i + 0.5) / steps;
          ctx.quadraticCurveTo(
            sx + dx * mid + (dy / steps) * 0.4,
            sy + dy * mid - (dx / steps) * 0.4,
            sx + (dx * (i + 1)) / steps,
            sy + (dy * (i + 1)) / steps,
          );
        }
      }
      break;
    }
    case "Seta":
      traceArrow(ctx, x, y, ex, ey, unit);
      break;
    case measurementKind: {
      ctx.moveTo(x, y);
      ctx.lineTo(ex, ey);
      const length = Math.hypot(ex - x, ey - y);
      if (!length) break;
      const dx = (ey - y) / length * 5 * unit;
      const dy = (x - ex) / length * 5 * unit;
      for (const [px, py] of [[x, y], [ex, ey]]) {
        ctx.moveTo(px - dx, py - dy);
        ctx.lineTo(px + dx, py + dy);
      }
      break;
    }
    case "Chamada": {
      const [, [left, top], [right, bottom]] = points;
      traceCalloutArrow(ctx, points, unit);
      ctx.rect(left, top, right - left, bottom - top);
      break;
    }
    case "Caneta":
      ctx.moveTo(x, y);
      for (const [px, py] of points) ctx.lineTo(px, py);
      break;
  }
}

// Points are fractions of the displayed, rotated crop box.
function markLayout(ctx, mark, width, height, showLabel = true) {
  const points = mark.points.map(([x, y]) => [x * width, y * height]);
  const textUnit = Math.min(width, height) / 680;
  const unit = Math.max(0.65, textUnit);
  const isMeasurement = mark.kind === measurementKind;
  if (isMeasurement ? !mark.measurement : !showLabel || (mark.findingId === null && mark.kind !== "Nota"))
    return { points, unit, textUnit };
  const isCallout = mark.kind === "Chamada";
  const [x, y] = isMeasurement
    ? [(points[0][0] + points[1][0]) / 2, (points[0][1] + points[1][1]) / 2]
    : isCallout ? points[1] : points[0];
  ctx.font = "bold " + 11 * unit + "px sans-serif";
  const text = isMeasurement
    ? (showLabel && mark.findingId !== null ? ref(mark.findingId) + " · " : "") + formatMeasurement(mark.measurement)
    : mark.findingId === null ? "Nota" : ref(mark.findingId);
  const w = isMeasurement ? Math.min(width, ctx.measureText(text).width + 8 * unit)
    : ctx.measureText(text).width + 8 * unit;
  const h = 17 * unit;
  const bottom = isCallout ? points[2][1] : y;
  const badgeY = !isCallout || y >= h ? y - h : bottom + h <= height ? bottom : y;
  const label = {
    text,
    x: Math.max(0, Math.min(isMeasurement ? x - w / 2 : x, width - w)),
    y: Math.max(0, Math.min(badgeY, height - h)),
    width: w,
    height: h,
  };
  return { points, unit, textUnit, label };
}

export function paintedMarkBounds(ctx, mark, width, height) {
  ctx.save();
  const { points, unit, label } = markLayout(ctx, mark, width, height);
  ctx.restore();
  const style = mark.style ?? defaultStyle(mark.kind);
  const geometry = mark.textAnchor
    ? mark.textAnchor.rects.flatMap(([x, y, right, bottom]) =>
        [[x * width, y * height], [right * width, bottom * height]])
    : points;
  let left = width, top = height, right = 0, bottom = 0;
  for (const [x, y] of geometry) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const arrow = mark.kind === "Seta" || mark.kind === "Chamada";
  const padding = unit * (style.width / 2 + (arrow ? 12 : mark.kind === "Nuvem" || mark.kind === measurementKind ? 6 : 0));
  return {
    left: Math.min(left - padding, label?.x ?? left),
    top: Math.min(top - padding, label?.y ?? top),
    right: Math.max(right + padding, label ? label.x + label.width : right),
    bottom: Math.max(bottom + padding, label ? label.y + label.height : bottom),
  };
}

export function paint(ctx, mark, width, height, { showLabel = true } = {}) {
  const style = mark.style ?? defaultStyle(mark.kind);
  ctx.save();
  const { points, unit, textUnit, label } = markLayout(ctx, mark, width, height, showLabel);
  ctx.strokeStyle = ctx.fillStyle = style.color;
  ctx.globalAlpha = style.opacity;
  ctx.lineWidth = style.width * unit;
  ctx.lineJoin = ctx.lineCap = "round";
  if (mark.kind === "Chamada") {
    paintCallout(ctx, points, mark.text, unit, textUnit, label);
  } else if (mark.kind === "Nota" && !showLabel) {
    const [x, y] = points[0];
    ctx.beginPath();
    ctx.arc(x, y, 2.5 * unit, 0, 2 * Math.PI);
    ctx.fill();
  } else {
    traceMark(ctx, mark, points, unit, width, height);
    if (mark.kind === "Destaque") ctx.fill();
    else ctx.stroke();
  }
  if (label) {
    const badgeOpacity = mark.kind === "Nota" ? style.opacity : 1;
    const badgeColor = mark.kind === "Nota" || mark.kind === measurementKind ? style.color : "#a72e1b";
    ctx.globalAlpha = badgeOpacity;
    ctx.fillStyle = badgeColor;
    ctx.fillRect(label.x, label.y, label.width, label.height);
    ctx.globalAlpha = 1;
    const bg = parseInt(badgeColor.slice(1), 16);
    const luminance =
      0.299 * (bg >> 16) + 0.587 * ((bg >> 8) & 255) + 0.114 * (bg & 255);
    ctx.fillStyle =
      luminance * badgeOpacity + 255 * (1 - badgeOpacity) > 150
        ? "#28251f"
        : "white";
    if (mark.kind === measurementKind) {
      ctx.fillText(label.text, label.x + 4 * unit, label.y + 12 * unit, Math.max(1, label.width - 8 * unit));
    } else ctx.fillText(label.text, label.x + 4 * unit, label.y + 12 * unit);
  }
  ctx.restore();
}

export function hitMark(ctx, mark, [nx, ny], tolerance) {
  const { width, height } = ctx.canvas;
  const x = nx * width;
  const y = ny * height;
  ctx.save();
  const { points, unit, label } = markLayout(ctx, mark, width, height);
  if (
    label &&
    x >= label.x - tolerance && x <= label.x + label.width + tolerance &&
    y >= label.y - tolerance && y <= label.y + label.height + tolerance
  ) {
    ctx.restore();
    return true;
  }
  traceMark(ctx, mark, points, unit, width, height);
  const style = mark.style ?? defaultStyle(mark.kind);
  ctx.lineWidth = style.width * unit + 2 * tolerance;
  ctx.lineCap = ctx.lineJoin = "round";
  const [startX, startY] = points[0];
  const filled = mark.kind === "Destaque" || mark.kind === "Chamada";
  const hit =
    ctx.isPointInStroke(x, y) ||
    (filled && ctx.isPointInPath(x, y)) ||
    Math.hypot(startX - x, startY - y) <= tolerance;
  ctx.restore();
  return hit;
}
