import { ref } from "./review.js";
import { describeAttribution } from "./authorship.js";
import { groupedReplies } from "./finding-conversation.js";

const fields = [
  ["comment", "Comentário"],
  ["reply", "Resposta"],
];

export function linkMark(review, markId, targetId) {
  const mark = review.marks.find(({ id }) => id === markId);
  const target = review.findings.find(({ id }) => id === targetId);
  if (!mark || !target || mark.findingId === targetId) return null;

  const marks = review.marks.map((item) =>
    item === mark ? { ...item, findingId: targetId } : item,
  );
  const keepsMarks = marks.some(({ findingId }) => findingId === mark.findingId);
  const source = keepsMarks ? null : review.findings.find(({ id }) => id === mark.findingId);
  if (!source) return { state: { marks, findings: review.findings }, target, source: null, conflicts: [] };

  const merged = { ...target };
  // The joined text in reply is a compatibility summary, not a new message.
  const history = groupedReplies(target, source);
  if (history) merged.replyHistory = history;
  if (source.references?.length) {
    merged.references = [...(target.references ?? []), ...source.references];
  }
  const conflicts = [];
  if (target.author.trim() && source.author.trim() && target.author !== source.author)
    conflicts.push("Autor");
  for (const [key, label] of fields) {
    if (!source[key].trim() || source[key] === target[key]) continue;
    if (!target[key].trim()) {
      merged[key] = source[key];
      if (key === "reply" && source.replyAttribution)
        merged.replyAttribution = source.replyAttribution;
    } else {
      conflicts.push(label);
      merged[key] = target[key] + "\n\n" + ref(source.id) + "\n" + source[key];
      if (key === "reply") delete merged.replyAttribution;
    }
  }
  for (const { id, label } of review.customFields ?? []) {
    const fromValue = source.fieldValues?.[id];
    const toValue = target.fieldValues?.[id];
    if (!fromValue || fromValue === toValue) continue;
    if (toValue) {
      conflicts.push(label);
      const note = "Campo anterior de " + ref(source.id) + " · " + label + " — " + fromValue;
      merged.comment = [merged.comment, note].filter(Boolean).join("\n\n");
    } else merged.fieldValues = { ...merged.fieldValues, [id]: fromValue };
  }
  if (source.author.trim() || source.createdAt) {
    const origin = "Origem de " + ref(source.id) + " · " +
      describeAttribution(source.author, source.createdAt);
    merged.comment = [merged.comment, origin].filter(Boolean).join("\n\n");
  }
  if (target.status === "Aberto") {
    merged.status = source.status;
  } else if (source.status !== target.status && source.status !== "Aberto") {
    conflicts.push("Situação");
    const note = "Situação anterior de " + ref(source.id) + " · " + source.status;
    merged.comment = [merged.comment, note].filter(Boolean).join("\n\n");
  }
  if (source.events?.length) {
    merged.events = [...(target.events ?? []), ...source.events.map((event) => ({
      ...event, sourceFindingId: event.sourceFindingId ?? source.id,
    }))].sort((a, b) => a.at.localeCompare(b.at));
  }
  const findings = review.findings
    .filter((item) => item !== source)
    .map((item) => (item === target ? merged : item));
  return { state: { marks, findings }, target, source, conflicts };
}

export function releaseMarks(review, findingId, markId = null) {
  const matches = (mark) =>
    mark.findingId === findingId && (markId === null || mark.id === markId);
  if (findingId === null || !review.marks.some(matches)) return null;
  return {
    marks: review.marks.map((mark) => matches(mark) ? { ...mark, findingId: null } : mark),
  };
}

export function startFinding(review, markId, { author = "", createdAt } = {}) {
  const mark = review.marks.find(({ id, findingId }) => id === markId && findingId === null);
  if (!mark) return null;
  const id = review.lastFindingId + 1;
  if (!Number.isSafeInteger(id)) throw Error("A revisão atingiu o limite de numeração de apontamentos.");
  const finding = {
    id,
    page: mark.page,
    author,
    ...(createdAt !== undefined && { createdAt }),
    comment: "",
    reply: "",
    status: "Aberto",
  };
  return {
    lastFindingId: id,
    findings: [...review.findings, finding],
    marks: review.marks.map((item) => item === mark ? { ...item, findingId: id } : item),
  };
}
