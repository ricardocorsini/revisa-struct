import assert from "node:assert/strict";
import test from "node:test";
import {
  changeFieldValue, moveCustomField, removeCustomField, saveCustomField,
} from "../src/custom-fields.js";
import { appendMarks, createReview, pack, unpack, validateReview } from "../src/review.js";
import { createReviewHistory, snapshotReview } from "../src/review-history.js";
import { filterFindings } from "../src/finding-list.js";
import { linkMark } from "../src/mark-groups.js";

const pdf = new Uint8Array([37, 80, 68, 70]);
const note = { kind: "Nota", points: [[.34, .51]] };

const assign = (review, patch) => Object.assign(review, patch);
const magic = (bytes) => new TextDecoder().decode(bytes.slice(0, 8));

test("persiste tipos, ordem e visibilidade usando identificadores estáveis", async () => {
  const review = createReview("prancha.pdf");
  const finding = appendMarks(review, 1, [note], "new", { author: "Ana", comment: "Conferir apoio" });
  const legacyBytes = new Uint8Array(await pack(pdf, review).arrayBuffer());
  assert.equal(magic(legacyBytes), "REVISA02");
  assert.deepEqual(unpack(legacyBytes), { review, pdf });

  assign(review, saveCustomField(review, { label: "Disciplina", type: "choice", options: ["Estruturas", "Arquitetura"] }));
  assign(review, saveCustomField(review, { label: "Prazo", type: "date" }));
  assign(review, saveCustomField(review, { label: "Responsável", type: "text" }));
  const [discipline, due, owner] = review.customFields;
  assign(finding, changeFieldValue(finding, discipline, "Estruturas"));
  assign(finding, changeFieldValue(finding, due, "2028-02-29"));
  assign(finding, changeFieldValue(finding, owner, "  Maria  "));
  assign(review, moveCustomField(review, discipline.id, 1));
  assign(review, saveCustomField(review, { ...discipline, label: "Área técnica", visible: false }));
  assert.deepEqual(review.customFields.map(({ id }) => id), [due.id, discipline.id, owner.id]);
  assert.equal(review.customFields[1].visible, false);
  assert.deepEqual(finding.fieldValues, { [discipline.id]: "Estruturas", [due.id]: "2028-02-29", [owner.id]: "Maria" });
  assert.equal(review.marks[0].findingId, finding.id);

  const bytes = new Uint8Array(await pack(pdf, review).arrayBuffer());
  assert.equal(magic(bytes), "REVISA07");
  assert.deepEqual(unpack(bytes), { review, pdf });
});

test("rejeita valores incompatíveis e exclusão de opções em uso", () => {
  const review = createReview("prancha.pdf");
  const finding = appendMarks(review, 1, [note], "new");
  assign(review, saveCustomField(review, { label: "Prioridade", type: "choice", options: ["Alta", "Média", "Baixa"] }));
  assign(review, saveCustomField(review, { label: "Prazo", type: "date" }));
  const [priority, due] = review.customFields;

  assert.throws(() => changeFieldValue(finding, due, "2026-02-29"), /data válida/i);
  assert.throws(() => changeFieldValue(finding, priority, "Urgente"), /opções/i);
  assert.throws(() => saveCustomField(review, { label: " prioridade ", type: "text" }), /nome/i);
  assign(finding, changeFieldValue(finding, priority, "Alta"));
  assert.throws(() => saveCustomField(review, { ...priority, options: ["Média", "Baixa"] }), /opção.*em uso/i);
  assert.throws(() => validateReview({ ...review, findings: [{ ...finding, fieldValues: { 17: "Alta" } }] }), /valor.*campo/i);
  assert.throws(() => validateReview({ ...review, customFields: [priority, priority] }), /campos personalizados/i);
});

test("retirar campo e desfazer preserva a identidade dos dados sem reutilizar IDs", () => {
  const review = createReview("prancha.pdf");
  const history = createReviewHistory();
  const finding = appendMarks(review, 1, [note], "new");
  history.record(snapshotReview(review));
  assign(review, saveCustomField(review, { label: "Disciplina", type: "text" }));
  const [discipline] = review.customFields;
  assert.ok(history.undo(review));
  assert.equal(review.customFields, undefined);
  assert.equal(review.lastCustomFieldId, discipline.id);
  assert.ok(history.redo(review));
  assign(review.findings[0], changeFieldValue(review.findings[0], discipline, "Estruturas"));
  history.record(snapshotReview(review));

  assign(review, removeCustomField(review, discipline.id));
  assert.equal(review.customFields, undefined);
  assert.equal(review.findings[0].fieldValues, undefined);
  assert.equal(review.marks[0].findingId, finding.id);
  assert.ok(history.undo(review));
  assert.equal(review.findings[0].fieldValues[discipline.id], "Estruturas");
  assert.ok(history.redo(review));
  assign(review, saveCustomField(review, { label: "Responsável", type: "text" }));
  assert.ok(review.customFields[0].id > discipline.id);
});

test("filtros tipados compõem a triagem e ordenam escolha pela ordem configurada", () => {
  const review = createReview("prancha.pdf");
  const first = appendMarks(review, 1, [note], "new", { author: "Rosa" });
  const second = appendMarks(review, 2, [note], "new", { author: "Rosa" });
  const third = appendMarks(review, 1, [note], "new", { author: "Carlos" });
  const empty = appendMarks(review, 1, [note], "new", { author: "Rosa" });
  assign(review, saveCustomField(review, { label: "Prioridade", type: "choice", options: ["Média", "Alta"] }));
  assign(review, saveCustomField(review, { label: "Responsável", type: "text" }));
  assign(review, saveCustomField(review, { label: "Prazo", type: "date" }));
  const [priority, owner, due] = review.customFields;
  for (const [finding, rank, person, date] of [
    [first, "Alta", "Cássia Lima", "2026-12-09"],
    [second, "Média", "Cassia Silva", "2026-12-09"],
    [third, "Média", "Cássia Sousa", "2026-12-03"],
  ]) {
    assign(finding, changeFieldValue(finding, priority, rank));
    assign(finding, changeFieldValue(finding, owner, person));
    assign(finding, changeFieldValue(finding, due, date));
  }
  assert.deepEqual(filterFindings(review.findings, review.marks, {
    author: "Rosa",
    customFilters: [{ field: owner, value: "cassia" }, { field: due, value: "2026-12-09" }],
    customSort: priority,
  }), [second, first]);
  assert.deepEqual(filterFindings(review.findings, review.marks, {
    customFilters: [{ field: priority, value: "Alta" }],
  }), [first]);
  assert.deepEqual(filterFindings(review.findings, review.marks, { customSort: due }),
    [third, first, second, empty]);
});

test("agrupar preenche os campos vazios e registra os valores de origem em conflito", () => {
  const review = createReview("prancha.pdf");
  const target = appendMarks(review, 1, [note], "new");
  const source = appendMarks(review, 2, [note], "new");
  assign(review, saveCustomField(review, { label: "Prioridade", type: "choice", options: ["Alta", "Baixa"] }));
  assign(review, saveCustomField(review, { label: "Responsável", type: "text" }));
  const [priority, owner] = review.customFields;
  assign(target, changeFieldValue(target, priority, "Alta"));
  assign(source, changeFieldValue(source, priority, "Baixa"));
  assign(source, changeFieldValue(source, owner, "Maria"));
  const plan = linkMark(review, review.marks[1].id, target.id);
  assert.deepEqual(plan.conflicts, ["Prioridade"]);
  assert.equal(plan.state.findings.length, 1);
  assert.equal(plan.state.findings[0].fieldValues[priority.id], "Alta");
  assert.equal(plan.state.findings[0].fieldValues[owner.id], "Maria");
  assert.match(plan.state.findings[0].comment, /R-02 · Prioridade — Baixa/);
});
