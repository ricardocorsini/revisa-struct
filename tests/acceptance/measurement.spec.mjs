import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { degrees, PDFDocument } from "pdf-lib";
import { unpack } from "../../src/review.js";

test("calibra uma folha recortada e rotacionada e mede em 100% e 300%", async ({ page }, info) => {
  const original = await PDFDocument.create();
  const sheet = original.addPage([620, 880]);
  sheet.setCropBox(40, 50, 480, 720);
  sheet.setRotation(degrees(90));
  sheet.drawText("PRANCHA DE MEDICAO", { x: 300, y: 210, size: 18 });
  for (const [x, y, length] of [[304, 140, 360], [160, 230, 180]]) {
    sheet.drawLine({ start: { x, y }, end: { x, y: y + length }, thickness: 1 });
  }
  original.addPage([595, 842]).drawText("SEM CALIBRACAO", { x: 60, y: 760 });
  const source = Buffer.from(await original.save());
  const field = (id) => page.locator("#" + id);
  const canvas = field("marks");

  async function open(file) {
    await field("file").setInputFiles(file);
    await expect(page.locator("#paper .textLayer")).toContainText("PRANCHA DE MEDICAO");
    await expect(page.locator("main")).toHaveJSProperty("inert", false);
  }
  async function zoom(value, expected) {
    await field("zoom").selectOption(value);
    await expect.poll(async () => Math.round((await canvas.boundingBox()).width)).toBe(expected);
    await field("scroll").evaluate((area) => area.scrollTo(0, 0));
  }
  async function drag([x1, y1], [x2, y2], expectedPreview, whileHolding) {
    const { x, y, width, height } = await canvas.boundingBox();
    await page.mouse.move(x + x1 * width, y + y1 * height);
    await page.mouse.down();
    await page.mouse.move(x + x2 * width, y + y2 * height, { steps: 8 });
    if (expectedPreview) await expect(field("measurement-preview")).toHaveText(expectedPreview);
    await whileHolding?.();
    await page.mouse.up();
  }
  async function calibrate(value, origin, scale) {
    await field("calibrate-page").click();
    await drag([.125, .55], [.625, .55]);
    const dialog = page.getByRole("dialog", { name: "Calibrar escala da folha" });
    await expect(dialog).toBeVisible();
    await field("calibration-distance").fill(value);
    await field("calibration-unit").selectOption("m");
    await field("calibration-origin").fill(origin);
    await expect(field("calibration-preview")).toHaveText("Escala " + scale);
    await field("calibration-save").click();
    await expect(dialog).toBeHidden();
  }

  await page.goto("/");
  await open({ name: "prancha.pdf", mimeType: "application/pdf", buffer: source });
  await zoom("1", 720);
  await field("tool").selectOption("Distância");
  await expect(field("measurement-status")).toContainText("Escala indefinida");
  await drag([.25, .25], [.50, .25]);
  await expect(field("message")).toContainText("Calibre a folha");
  await expect(field("undo")).toBeDisabled();

  await calibrate("12.7", "Cota do eixo A", "1:100");
  await expect(field("measurement-status")).toContainText("Escala 1:100");
  await field("mark-target").selectOption("new");
  await drag([.25, .25], [.50, .25], "635,00 cm");
  await field("comment").fill("Conferir distância entre apoios");
  await field("comment").press("Tab");

  await zoom("3", 2160);
  await field("mark-target").selectOption("free");
  await drag([.25, .25], [.50, .25], "635,00 cm");
  await expect(field("message")).toContainText("635,00 cm");
  await zoom("1", 720);
  await calibrate("6.35", "Cota revisada", "1:50");
  await expect(field("measurement-status")).toContainText("Escala 1:50");
  await drag([.25, .35], [.50, .35], "317,50 cm");
  await expect(field("message")).toContainText("317,50 cm");

  await field("zoom").selectOption("whole");
  await expect.poll(async () => Math.round((await canvas.boundingBox()).width)).not.toBe(720);
  const area = field("scroll");
  const initialHeight = await area.evaluate((el) => el.clientHeight);
  await drag([.25, .45], [.50, .45], /cm$/, async () => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect.poll(() => area.evaluate((el) => el.clientHeight)).toBeLessThan(initialHeight);
    // Wait past the fit observer's debounce while the pointer is held.
    await page.waitForTimeout(250);
    await expect(field("measurement-preview")).toHaveText(/cm$/);
  });
  await expect(field("message")).toContainText("Medição de");
  await field("undo").click();

  const [download] = await Promise.all([page.waitForEvent("download"), field("save").click()]);
  const path = info.outputPath("medicoes.revisa");
  await download.saveAs(path);
  const { review, pdf } = unpack(new Uint8Array(await readFile(path)));
  expect(Buffer.from(pdf)).toEqual(source);
  expect(review.marks.map(({ measurement, findingId }) => [measurement.calibrationId, measurement.length, findingId]))
    .toEqual([[1, 635, 1], [1, 635, null], [2, 317.5, null]]);
  expect(review.measurementCalibrations.map(({ distance, unit, origin }) => [distance, unit, origin]))
    .toEqual([[12.7, "m", "Cota do eixo A"], [6.35, "m", "Cota revisada"]]);

  await open(path);
  await field("tool").selectOption("Distância");
  await expect(field("measurement-status")).toContainText("Escala 1:50");
  await field("next").click();
  await expect(page.locator("#paper .textLayer")).toContainText("SEM CALIBRACAO");
  await expect(field("measurement-status")).toContainText("Escala indefinida");
});
