import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const directory = new URL("../public/exemplos/", import.meta.url);
const standardFontDataUrl = fileURLToPath(new URL("../node_modules/pdfjs-dist/standard_fonts", import.meta.url)) + "/";

async function readExample(t, name, count) {
  const task = getDocument({
    data: new Uint8Array(await readFile(new URL(name + ".pdf", directory))),
    standardFontDataUrl,
  });
  t.after(() => task.destroy());
  const pdf = await task.promise;
  assert.equal(pdf.numPages, count);
  const pages = [];
  for (let pageNo = 1; pageNo <= count; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const { width, height } = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    const lines = items.filter((item) => "str" in item).map(({ str }) => str);
    assert.ok(lines.includes("Material didático. Não usar como especificação de projeto."));
    pages.push({ landscape: width > height, lines });
  }
  return pages;
}

test("prancha sintética ganha cota e muda para a página física 2 na revisão", async (t) => {
  const [original] = await readExample(t, "prancha-ancoragem-r00", 1);
  const [cover, revised] = await readExample(t, "prancha-ancoragem-r01", 2);
  assert.ok(original.landscape && cover.landscape && revised.landscape);
  assert.ok(original.lines.includes("Cota de ancoragem não informada"));
  assert.ok(cover.lines.includes("A prancha E-01 está na página física 2."));
  assert.ok(revised.lines.includes("Cota de ancoragem: 250 mm"));
});

test("memória sintética permite citar a hipótese e localizar a tabela em outra página", async (t) => {
  for (const [revision, coefficient] of [["r00", "1,20"], ["r01", "1,25"]]) {
    const [first, second] = await readExample(t, "memoria-coeficiente-" + revision, 2);
    assert.ok(!first.landscape && !second.landscape);
    assert.ok(first.lines.includes("Coeficiente de ajuste: " + coefficient));
    assert.ok(second.lines.includes("Tabela 1 - Quadro de valores"));
    assert.ok(second.lines.includes("1,25"));
  }
});
