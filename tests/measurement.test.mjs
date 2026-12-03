import assert from "node:assert/strict";
import test from "node:test";
import {
  describeMeasurement, formatMeasurement, formatScale, measureDistance, measurementKind, nextCalibration,
  pageDistance, validCalibrations, validMeasuredMark,
} from "../src/measurement.js";
import { appendMarks, createReview, pack, unpack } from "../src/review.js";
import { createReviewHistory, snapshotReview } from "../src/review-history.js";

const size = { width: 720, height: 480 };
const points = [[.125, .5], [.625, .5]];
const input = { page: 1, points, size, distance: 12.7, unit: "m", origin: "Cota do eixo A" };

test("converte cota em metros para medição em centímetros no plano visível da folha", () => {
  const reference = nextCalibration([], input);
  const measured = measureDistance([[.25, .25], [.50, .25]], reference, "cm", 2);
  assert.equal(formatMeasurement(measured), "635,00 cm");
  assert.equal(formatScale(reference), "1:100");
  assert.equal(describeMeasurement(measured, reference),
    "Medição de 635,00 cm · 2 casas decimais · Escala 1:100 · cota de 12,7 m · Cota do eixo A");

  assert.equal(pageDistance([[0, 0], [.25, .25]], size), Math.hypot(180, 120));
  const rotated = nextCalibration([], { ...input, size: { width: size.height, height: size.width },
    points: [[.5, .125], [.5, .625]] });
  assert.deepEqual(measureDistance([[.75, .25], [.75, .50]], rotated, "cm", 2), measured);
});

test("recalibrar cria uma referência nova e preserva as medições gravadas", () => {
  const before = nextCalibration([], input);
  const after = nextCalibration([before], { ...input, distance: 6.35 });
  const original = measureDistance(points, before, "cm", 2);
  const updated = measureDistance(points, after, "cm", 2);
  const mark = { page: 1, kind: measurementKind, points, measurement: original };
  assert.equal(formatMeasurement(original), "1.270,00 cm");
  assert.equal(formatMeasurement(updated), "635,00 cm");
  assert.notEqual(original.calibrationId, updated.calibrationId);
  assert.ok(validCalibrations([before, after]));
  assert.ok(validMeasuredMark(mark, before));
  assert.equal(validMeasuredMark(mark, after), false);
  assert.equal(validMeasuredMark({ ...mark, page: 2 }, before), false);
  assert.equal(validMeasuredMark({ ...mark, kind: "Seta" }, before), false);
});

test("rejeita escala indefinida, pontos coincidentes e metadados sem precisão válida", () => {
  const reference = nextCalibration([], input);
  assert.equal(measureDistance(points, null, "cm", 2), null);
  assert.equal(measureDistance([points[0], points[0]], reference, "cm", 2), null);
  assert.equal(measureDistance(points, reference, "m", -1), null);
  assert.equal(validCalibrations([reference, reference]), false);
  assert.equal(validCalibrations([null]), false);
  assert.throws(() => nextCalibration([], { ...input, distance: 0 }), /distância positiva/);
  assert.throws(() => nextCalibration([], { ...input, points: [points[0], points[0]] }), /dois pontos distintos/);
});

test("grava calibrações e campos personalizados no REVISA07 e preserva o PDF", async () => {
  const review = createReview("Prancha.pdf");
  const history = createReviewHistory();
  const first = nextCalibration([], input);
  const second = nextCalibration([first], { ...input, distance: 25.4 });
  review.measurementCalibrations = [first];
  const measurement = measureDistance(points, first, "cm", 2);
  const finding = appendMarks(review, 1, [{ kind: measurementKind, points, measurement }], "new");
  review.lastCustomFieldId = 1;
  review.customFields = [{ id: 1, type: "choice", label: "Disciplina", visible: true, options: ["Estrutura"] }];
  finding.fieldValues = { 1: "Estrutura" };
  history.record(snapshotReview(review));
  review.measurementCalibrations.push(second);
  const pdf = Uint8Array.of(37, 80, 68, 70);
  const bytes = new Uint8Array(await pack(pdf, review).arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), "REVISA07");
  assert.deepEqual(unpack(bytes), { review, pdf });
  assert.ok(history.undo(review));
  assert.deepEqual(review.measurementCalibrations, [first]);
  assert.deepEqual(review.marks[0].measurement, measurement);
  review.marks[0].measurement.calibrationId = 2;
  assert.throws(() => pack(pdf, review), /Calibração ou comprimento inválido/);
});
