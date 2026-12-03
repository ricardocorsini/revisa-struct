import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { appendMarks, createReview, pack, unpack } from "../../src/review.js";

const field = (page, id) => page.locator("#" + id);
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function legacyReview() {
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]).drawText("Triagem de quatro ocorrências", { x: 40, y: 705, size: 18 });
  const original = await pdf.save();
  const review = createReview("triagem.pdf");
  for (const [index, comment] of ["Apoio da viga", "Rota de dutos", "Cota de pilar", "Vão da porta"].entries()) {
    appendMarks(review, 1, [{ kind: "Nota", points: [[.19 + index * .14, .5]] }], "new", {
      author: "Ana", comment,
    });
  }
  const saved = await pack(original, review).arrayBuffer();
  return { saved: Buffer.from(saved), original, review };
}

async function open(page, file) {
  await field(page, "file").setInputFiles(file);
  await expect(field(page, "message")).toContainText("Documento aberto.");
  await expect(page.locator("main")).toHaveJSProperty("inert", false);
  await expect(page.locator("#paper .textLayer")).toContainText("Triagem de quatro ocorrências");
}

test("configura triagem de revisão antiga e reabre os valores tipados com os vínculos originais", async ({ page }) => {
  const { saved, original, review } = await legacyReview();
  await page.goto("/");
  await open(page, { name: "antiga.revisa", mimeType: "application/octet-stream", buffer: saved });
  expect(saved.subarray(0, 8).toString()).toBe("REVISA02");
  const findingList = field(page, "list");
  const rows = findingList.locator("button[data-finding-id]");
  const table = page.getByRole("table", { name: "Apontamentos e campos" });
  await expect(rows).toHaveCount(4);
  await expect(table).toHaveCount(0);

  const configure = button(page, "Configurar campos");
  await configure.click();
  const settings = page.getByRole("dialog", { name: "Campos e colunas de triagem" });
  await settings.getByRole("button", { name: "Usar exemplo de triagem" }).click();
  await settings.getByRole("button", { name: "Concluir" }).click();
  await expect(table.getByRole("columnheader")).toHaveText([
    "Apontamento", "Disciplina", "Prioridade", "Responsável", "Prazo",
  ]);

  const editor = field(page, "custom-field-editor");
  const values = [
    ["Estruturas", "Baixa", "Lia", "2026-12-12"],
    ["Instalações", "Média", "Raul", "2026-12-08"],
    ["Estruturas", "Alta", "André", "2026-12-05"],
    ["Arquitetura", "Baixa", "Lia", "2026-12-06"],
  ];
  for (const [index, [discipline, priority, owner, due]] of values.entries()) {
    await findingList.locator("button[data-finding-id='" + (index + 1) + "']").click();
    await editor.getByRole("combobox", { name: "Disciplina", exact: true }).selectOption(discipline);
    await editor.getByRole("combobox", { name: "Prioridade", exact: true }).selectOption(priority);
    const assigned = editor.getByLabel("Responsável", { exact: true });
    await assigned.fill(owner);
    await assigned.press("Tab");
    const deadline = editor.getByLabel("Prazo", { exact: true });
    await deadline.fill(due);
    await deadline.blur();
  }

  await configure.click();
  await settings.getByRole("button", { name: "Subir campo Prioridade" }).click();
  await settings.getByRole("button", { name: "Editar campo Prioridade" }).click();
  await settings.getByRole("textbox", { name: "Nome do campo" }).fill("Urgência");
  await settings.getByRole("button", { name: "Salvar campo" }).click();
  await settings.getByRole("checkbox", { name: "Mostrar coluna Prazo" }).uncheck();
  await settings.getByRole("button", { name: "Concluir" }).click();
  await expect(table.getByRole("columnheader")).toHaveText(["Apontamento", "Urgência", "Disciplina", "Responsável"]);
  await expect(editor.getByLabel("Prazo", { exact: true })).toHaveValue("2026-12-06");

  await field(page, "custom-field-filter-summary").click();
  await field(page, "custom-field-filters").getByLabel("Filtrar por Disciplina").selectOption("Estruturas");
  await expect(field(page, "finding-count")).toHaveText("2 de 4 apontamentos");
  await field(page, "finding-sort").selectOption({ label: "Urgência" });
  await expect(rows).toHaveText([/R-03/, /R-01/]);
  await expect(table.locator("tbody tr").first().getByRole("cell").nth(1)).toHaveText("Alta");

  const [download] = await Promise.all([page.waitForEvent("download"), field(page, "save").click()]);
  const packaged = await readFile(await download.path());
  await expect(field(page, "message")).toContainText("Revisão salva");
  expect(packaged.subarray(0, 8).toString()).toBe("REVISA07");
  const unpacked = unpack(packaged);
  expect(Buffer.from(unpacked.pdf)).toEqual(Buffer.from(original));
  expect(unpacked.review.marks).toEqual(review.marks);
  expect(unpacked.review.findings.at(-1).comment).toBe("Vão da porta");
  expect(unpacked.review.findings.map(({ fieldValues }) => Object.values(fieldValues))).toEqual(values);
  const originalFieldIds = unpacked.review.customFields.map(({ id }) => id);
  expect(originalFieldIds).toEqual([2, 1, 3, 4]);

  await open(page, { name: "triagem.revisa", mimeType: "application/octet-stream", buffer: packaged });
  await expect(field(page, "finding-count")).toHaveText("4 de 4 apontamentos");
  await expect(table.getByRole("columnheader")).toHaveText(["Apontamento", "Urgência", "Disciplina", "Responsável"]);
  await rows.last().click();
  await expect(editor.getByLabel("Prazo", { exact: true })).toHaveValue("2026-12-06");

  await configure.click();
  let deletePrompt;
  page.once("dialog", async (dialog) => {
    deletePrompt = dialog.message();
    await dialog.dismiss();
  });
  await settings.getByRole("button", { name: "Excluir campo Prazo" }).click();
  expect(deletePrompt).toContain("4 apontamentos");
  await expect(settings.getByRole("button", { name: "Editar campo Prazo" })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await settings.getByRole("button", { name: "Excluir campo Prazo" }).click();
  await expect(settings.getByRole("button", { name: "Editar campo Prazo" })).toHaveCount(0);
  await settings.getByRole("button", { name: "Concluir" }).click();
  await expect(editor.getByLabel("Prazo", { exact: true })).toHaveCount(0);
  await field(page, "undo").click();
  await rows.last().click();
  await expect(editor.getByLabel("Prazo", { exact: true })).toHaveValue("2026-12-06");
});

test("cria um campo seletor e mostra somente as opções configuradas", async ({ page }) => {
  const { saved } = await legacyReview();
  await page.goto("/");
  await open(page, { name: "antiga.revisa", mimeType: "application/octet-stream", buffer: saved });
  await button(page, "Configurar campos").click();
  const settings = page.getByRole("dialog", { name: "Campos e colunas de triagem" });
  await settings.getByRole("button", { name: "Novo campo" }).click();
  await settings.getByLabel("Nome do campo").fill("Prioridade de revisão");
  await settings.getByLabel("Tipo do campo").selectOption("choice");
  const choices = settings.getByLabel("Opções, uma por linha");
  await choices.fill("Alta\nalta");
  await settings.getByRole("button", { name: "Salvar campo" }).click();
  await expect(settings.getByRole("alert")).toContainText("opções distintas");
  await choices.fill("Alta\nNormal");
  await settings.getByRole("button", { name: "Salvar campo" }).click();
  await settings.getByRole("button", { name: "Concluir" }).click();
  await field(page, "list").locator("[data-finding-id='1']").click();
  await field(page, "custom-field-editor").getByLabel("Prioridade de revisão").selectOption("Alta");
  const options = field(page, "custom-field-editor").getByLabel("Prioridade de revisão").locator("option");
  await expect(options).toHaveText(["Sem valor", "Alta", "Normal"]);
  await expect(page.getByRole("table").locator("tbody tr").first()).toContainText("Alta");
});

test("recupera um campo de triagem ainda em edição sem tornar o rascunho um arquivo salvo", async ({ page, context }) => {
  const { saved } = await legacyReview();
  const file = { name: "triagem.revisa", mimeType: "application/octet-stream" };
  await page.goto("/");
  await open(page, { ...file, buffer: saved });
  await button(page, "Configurar campos").click();
  const settings = page.getByRole("dialog", { name: "Campos e colunas de triagem" });
  await settings.getByRole("button", { name: "Usar exemplo de triagem" }).click();
  await settings.getByRole("button", { name: "Concluir" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), field(page, "save").click()]);
  const initial = { ...file, buffer: await readFile(await download.path()) };
  await expect(field(page, "message")).toContainText("Revisão salva");
  await expect(field(page, "draft-status")).toBeHidden();
  await field(page, "list").locator("[data-finding-id='1']").click();
  const owner = field(page, "custom-field-editor").getByLabel("Responsável", { exact: true });
  await owner.fill("Lia Revisora");
  await expect(owner).toBeFocused();
  await expect(field(page, "draft-status")).toContainText("Rascunho local atualizado");
  expect(unpack(initial.buffer).review.findings[0].fieldValues).toBeUndefined();
  await page.close({ runBeforeUnload: false });

  const resumed = await context.newPage();
  await resumed.goto("/");
  await field(resumed, "file").setInputFiles(initial);
  await button(resumed, "Restaurar").click();
  await expect(resumed.locator("main")).toHaveJSProperty("inert", false);
  await field(resumed, "list").locator("[data-finding-id='1']").click();
  await expect(field(resumed, "custom-field-editor").getByLabel("Responsável", { exact: true })).toHaveValue("Lia Revisora");
  await expect(field(resumed, "name")).toContainText("•");
});
