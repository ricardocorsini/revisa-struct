import {
  calloutTextLimit,
  defaultStyle,
  kinds,
  validCalloutBox,
  validStyle,
} from "./review.js";
import { measurementKind } from "./measurement.js";

const format = "revisastruct-kit";
const version = 1;
export const kitByteLimit = 1024 * 1024;
const nameLimit = 80;
const textLimit = 2000;
const encoder = new TextEncoder();

export const nameKey = (name) =>
  name.trim().normalize("NFC").toLocaleLowerCase("pt-BR");
const validPoint = (point) =>
  Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);

function copyStyle(style) {
  if (!validStyle(style)) throw Error("O kit contém uma aparência inválida.");
  return { color: style.color, width: style.width, opacity: style.opacity };
}

function normalizeMark(mark) {
  if (mark?.kind === measurementKind)
    throw Error("Marcas de distância precisam da escala da folha e não podem entrar em um modelo.");
  if (
    !kinds.includes(mark?.kind) ||
    !Array.isArray(mark.offsets) ||
    !mark.offsets.length ||
    !mark.offsets.every(validPoint)
  )
    throw Error("O kit contém uma marca com ferramenta ou geometria inválida.");
  const { kind, offsets } = mark;
  const result = {
    kind,
    offsets: offsets.map(([x, y]) => [x, y]),
    style: copyStyle(mark.style),
  };
  if (kind === "Chamada") {
    if (
      !validCalloutBox(offsets) ||
      typeof mark.text !== "string" ||
      mark.text.length > calloutTextLimit
    )
      throw Error("O kit contém uma caixa ou um texto de chamada inválido.");
    result.text = mark.text;
  }
  return result;
}

function normalizeItem(item) {
  if (
    typeof item?.name !== "string" ||
    !item.name.trim() ||
    item.name.trim().length > nameLimit
  )
    throw Error("Dê ao item um nome de até 80 caracteres.");
  const name = item.name.trim();
  if (item.type === "preset" && kinds.includes(item.kind))
    return {
      type: "preset",
      name,
      kind: item.kind,
      style: copyStyle(item.style),
    };
  if (
    item.type === "model" &&
    typeof item.comment === "string" &&
    item.comment.length <= textLimit &&
    Array.isArray(item.marks) &&
    item.marks.length
  ) {
    const marks = item.marks.map(normalizeMark);
    if (marks[0].offsets[0].some((coord) => coord !== 0))
      throw Error("A âncora do modelo é inválida.");
    return { type: "model", name, comment: item.comment, marks };
  }
  throw Error("O kit contém um item incompleto ou de tipo desconhecido.");
}

function normalizeItems(items) {
  if (!Array.isArray(items))
    throw Error("O kit não contém uma lista de ferramentas.");
  const names = new Set();
  return items.map((value) => {
    const item = normalizeItem(value);
    const key = nameKey(item.name);
    if (names.has(key))
      throw Error("Já existe um item chamado “" + item.name + "”.");
    names.add(key);
    return item;
  });
}

function checkSize(text) {
  if (encoder.encode(text).length > kitByteLimit)
    throw Error("A biblioteca comporta até 1 MiB de estilos e modelos.");
}

export function kitText(items) {
  const text = JSON.stringify({
    format,
    version,
    items: normalizeItems(items),
  });
  checkSize(text);
  return text;
}

export function readKit(text) {
  checkSize(text);
  let reader;
  try {
    reader = JSON.parse(text);
  } catch {
    throw Error("O kit não contém JSON válido.");
  }
  if (reader?.format !== format || reader.version !== version)
    throw Error("Formato ou versão do kit incompatível.");
  return normalizeItems(reader.items);
}

export function createPreset(name, { kind, style }) {
  return normalizeItem({
    type: "preset",
    name,
    kind,
    style: style ?? defaultStyle(kind),
  });
}

export function createModel(
  name,
  marks,
  { width, height },
  comment,
  includeCalloutText,
) {
  const [anchorX, anchorY] = marks[0].points[0];
  const unit = Math.min(width, height);
  return normalizeItem({
    type: "model",
    name,
    comment,
    marks: marks.map(({ kind, style, points, text }) => ({
      kind,
      style: style ?? defaultStyle(kind),
      offsets: points.map(([x, y]) => [
        ((x - anchorX) * width) / unit,
        ((y - anchorY) * height) / unit,
      ]),
      ...(kind === "Chamada" && { text: includeCalloutText ? text : "" }),
    })),
  });
}

export function placeModel(model, [x, y], { width, height }) {
  const unit = Math.min(width, height);
  if (!(unit > 0)) return null;
  let left = 0,
    right = 0,
    top = 0,
    bottom = 0;
  for (const mark of model.marks) {
    for (const [dx, dy] of mark.offsets) {
      left = Math.min(left, dx);
      right = Math.max(right, dx);
      top = Math.min(top, dy);
      bottom = Math.max(bottom, dy);
    }
  }
  const scale = Math.min(
    1,
    (0.98 * (width / unit)) / (right - left),
    (0.98 * (height / unit)) / (bottom - top),
  );
  if (!(scale > 0)) return null;
  const marks = model.marks.map(({ kind, style, offsets, text }) => ({
    kind,
    style: { ...style },
    points: offsets.map(([dx, dy]) => [
      x + dx * scale * (unit / width),
      y + dy * scale * (unit / height),
    ]),
    ...(kind === "Chamada" && { text }),
  }));
  return marks.every(
    ({ kind, points }) =>
      (kind !== "Chamada" || validCalloutBox(points)) &&
      points.every((p) => p.every((n) => n >= 0 && n <= 1)),
  )
    ? marks
    : null;
}

export function mergeKit(current, imported, policy) {
  const merged = [...current];
  const indices = new Map(
    current.map((item, index) => [nameKey(item.name), index]),
  );
  const reserved = new Set(
    [...current, ...imported].map((item) => nameKey(item.name)),
  );
  for (const item of imported) {
    const index = indices.get(nameKey(item.name));
    if (index === undefined) merged.push(item);
    else if (policy === "replace") merged[index] = item;
    else if (policy === "copy") {
      let n = 2,
        name;
      do {
        const suffix = " (" + n++ + ")";
        name = item.name.slice(0, nameLimit - suffix.length).trimEnd() + suffix;
      } while (reserved.has(nameKey(name)));
      reserved.add(nameKey(name));
      merged.push({ ...item, name });
    }
  }
  return merged;
}
