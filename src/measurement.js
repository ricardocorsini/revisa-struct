export const measurementKind = "Distância";
export const measurementUnits = ["mm", "cm", "m"];
export const maximumMeasurementPrecision = 6;

const metersPerUnit = { mm: .001, cm: .01, m: 1 };
const metersPerPoint = .0254 / 72;
const formatters = Array.from({ length: maximumMeasurementPrecision + 1 }, (_, precision) =>
  new Intl.NumberFormat("pt-BR", { minimumFractionDigits: precision, maximumFractionDigits: precision }));
const shortNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });

const positive = (value) => Number.isFinite(value) && value > 0;
const positiveId = (value) => Number.isSafeInteger(value) && value > 0;
const validSize = ({ width, height } = {}) => positive(width) && positive(height);

function validPoint(point) {
  return Array.isArray(point) && point.length === 2 &&
    point.every((coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1);
}

export function pageDistance(points, size) {
  if (!Array.isArray(points) || points.length !== 2 || !points.every(validPoint) || !size || !validSize(size)) return 0;
  const [[x, y], [endX, endY]] = points;
  return Math.hypot((endX - x) * size.width, (endY - y) * size.height);
}

function referenceMeters(calibration) {
  return calibration.distance * metersPerUnit[calibration.unit];
}

function scaleRatio(calibration) {
  return referenceMeters(calibration) / (pageDistance(calibration.points, calibration.size) * metersPerPoint);
}

function validCalibration(calibration) {
  if (!calibration || !positiveId(calibration.id) || !positiveId(calibration.page) ||
      !positive(calibration.distance) || !measurementUnits.includes(calibration.unit) ||
      typeof calibration.origin !== "string" || !calibration.origin.trim() || calibration.origin.length > 120 ||
      pageDistance(calibration.points, calibration.size) <= .01) return false;
  const scale = scaleRatio(calibration);
  return positive(scale) && positive(1 / scale);
}

export function validCalibrations(calibrations) {
  return Array.isArray(calibrations) && calibrations.every((calibration, index) =>
    validCalibration(calibration) && (index === 0 || calibration.id > calibrations[index - 1].id));
}

export function nextCalibration(calibrations, { page, points, size, distance, unit, origin = "" }) {
  const calibration = {
    id: (calibrations.at(-1)?.id ?? 0) + 1,
    page,
    points,
    size,
    distance,
    unit,
    origin: origin.trim() || "Dois pontos na folha",
  };
  if (!validCalibration(calibration)) throw Error("Informe uma distância positiva e escolha dois pontos distintos.");
  return { ...calibration, points: points.map((point) => [...point]),
    size: { width: size.width, height: size.height } };
}

export function measureDistance(points, calibration, unit, precision) {
  if (!calibration || !measurementUnits.includes(unit) || !Number.isInteger(precision) ||
      precision < 0 || precision > maximumMeasurementPrecision) return null;
  const pointsLength = pageDistance(points, calibration.size);
  const length = pointsLength / pageDistance(calibration.points, calibration.size) *
    (referenceMeters(calibration) / metersPerUnit[unit]);
  return positive(length) ? { calibrationId: calibration.id, unit, precision, length } : null;
}

export function validMeasuredMark(mark, calibration) {
  const measurement = mark.measurement;
  if (mark.kind !== measurementKind) return measurement === undefined;
  if (!measurement || !calibration || calibration.page !== mark.page ||
      calibration.id !== measurement.calibrationId) return false;
  const expected = measureDistance(mark.points, calibration, measurement.unit, measurement.precision);
  return expected !== null && positive(measurement.length) &&
    Math.abs(measurement.length - expected.length) / expected.length <= 1e-10;
}

export function formatMeasurement({ length, unit, precision }) {
  return formatters[precision].format(length) + " " + unit;
}

export function formatScale(calibration) {
  const ratio = scaleRatio(calibration);
  return ratio >= 1 ? "1:" + shortNumber.format(ratio) : shortNumber.format(1 / ratio) + ":1";
}

export function describeCalibration(calibration) {
  return "Escala " + formatScale(calibration) + " · cota de " +
    shortNumber.format(calibration.distance) + " " + calibration.unit + " · " + calibration.origin;
}

export function describeMeasurement(measurement, calibration) {
  const { precision } = measurement;
  return "Medição de " + formatMeasurement(measurement) + " · " +
    precision + (precision === 1 ? " casa decimal" : " casas decimais") + " · " + describeCalibration(calibration);
}
