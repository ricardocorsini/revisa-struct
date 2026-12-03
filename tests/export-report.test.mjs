import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import * as PDFLib from "pdf-lib";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import * as exports from "../src/export.js";
import { measureDistance, measurementKind, nextCalibration } from "../src/measurement.js";
import { appendMarks, createReview } from "../src/review.js";

const testPdf = async () => {
  const original = await PDFLib.PDFDocument.create();
  for (const [number, size] of [[1, [620, 480]], [2, [780, 600]]]) {
    original.addPage(size).drawText("ORIGINAL " + number, { x: 32, y: 424 });
  }
  return original.save();
};

function loadPdf(t, bytes) {
  const task = getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: fileURLToPath(new URL("../node_modules/pdfjs-dist/standard_fonts", import.meta.url)) + "/",
  });
  t.after(() => task.destroy());
  return task.promise;
}

async function inspectPages(t, bytes) {
  const pdf = await loadPdf(t, bytes);
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const { items } = await page.getTextContent();
    pages.push({ page, items: items.filter((item) => "str" in item) });
  }
  return pages;
}

const contents = (pages) =>
  pages.flatMap(({ items }) => items.map(({ str }) => str)).join(" ");

test("as duas devolutivas identificam escala, unidade, precisão e origem das medições", async (t) => {
  t.mock.method(globalThis, "fetch", async (path) => {
    const file = String(path).split("/").at(-1);
    return new Response(await readFile(new URL("../node_modules/pdfjs-dist/standard_fonts/" + file, import.meta.url)));
  });
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  globalThis.window = { PDFLib, requestAnimationFrame: setImmediate };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const pdf = await PDFLib.PDFDocument.create();
  pdf.addPage([720, 480]).drawText("Prancha de medição", { x: 32, y: 424 });
  const bytes = await pdf.save();
  const source = await loadPdf(t, bytes);
  const review = createReview("Prancha.pdf");
  const scale = nextCalibration([], {
    page: 1, points: [[.125, .55], [.625, .55]], size: { width: 720, height: 480 },
    distance: 12.7, unit: "m", origin: "Cota do eixo A",
  });
  review.measurementCalibrations = [scale];
  for (const [y, target] of [[.25, "new"], [.36, null]]) {
    const points = [[.25, y], [.5, y]];
    appendMarks(review, 1, [{
      kind: measurementKind, points, measurement: measureDistance(points, scale, "cm", 2),
    }], target);
  }
  const expected = /Medição de 635,00 cm · 2 casas decimais · Escala 1:100 · cota de 12,7 m · Cota do eixo A/g;
  const report = await exports.report(source, review, { includeFree: true });
  const annotated = await exports.annotated(bytes, source, review, { pages: [1], includeFree: true });
  for (const output of [report, annotated]) {
    const pages = await inspectPages(t, await output.arrayBuffer());
    assert.equal((contents(pages).match(expected) ?? []).length, 2);
  }
});

test("relatório conserva texto pesquisável, comentário paginado e recorte nas duas saídas", async (t) => {
  t.mock.method(globalThis, "fetch", async (path) => {
    const file = String(path).split("/").at(-1);
    assert.match(file, /^LiberationSans-(Regular|Bold)\.ttf$/);
    return new Response(await readFile(new URL(
      "../node_modules/pdfjs-dist/standard_fonts/" + file,
      import.meta.url,
    )));
  });
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  globalThis.window = { PDFLib, requestAnimationFrame: setImmediate };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });

  const bytes = await testPdf();
  const source = await loadPdf(t, bytes);
  const longComment = Array.from({ length: 110 }, (_, i) =>
    "Linha " + (i + 1) + " · ação Ø γ: conferir armadura, cobrimento e recorte de revisão.",
  ).join("\n");
  const review = {
    name: "Revisão de ensaio.pdf",
    findings: [{
      id: 7,
      page: 2,
      status: "Respondido",
      author: "Lúcia Gonçalves",
      createdAt: "2026-11-29T12:20:00.000Z",
      comment: longComment,
      reply: "Resposta final com ação, Ø e γ.",
      replyAttribution: { author: "Bruno Alves", at: "2026-11-29T14:30:00.000Z" },
      events: [
        {
          field: "reply", previous: "", value: "Resposta preliminar do projetista.",
          author: "Bruno Alves", at: "2026-11-29T13:00:00.000Z",
        },
        {
          field: "status", previous: "Respondido", value: "Verificado",
          author: "Lúcia Gonçalves", at: "2026-11-29T14:00:00.000Z",
        },
        {
          field: "status", previous: "Verificado", value: "Aberto", reason: "Faltou revisar o corte.",
          author: "Lúcia Gonçalves", at: "2026-11-29T14:15:00.000Z",
        },
        {
          field: "reply", previous: "Resposta preliminar do projetista.", value: "Resposta final com ação, Ø e γ.",
          author: "Bruno Alves", at: "2026-11-29T14:30:00.000Z",
        },
        {
          field: "status", previous: "Aberto", value: "Respondido",
          author: "Bruno Alves", at: "2026-11-29T14:30:00.000Z",
        },
      ],
      references: [
        { page: 1, region: [0.1, 0.2, 0.3, 0.4], description: "Tabela C35" },
        { page: 2, description: "Trecho com C30" },
      ],
    }, {
      id: 8,
      page: 1,
      status: "Aberto",
      author: "",
      comment: "PalavraSemEspaços".repeat(65),
      reply: "Última resposta no relatório.\nMarca gráfica fora da fonte: 📐",
    }],
    marks: [{
      id: 1,
      findingId: 7,
      kind: "Destaque",
      page: 2,
      points: [[0.02, 0.02], [0.11, 0.1]],
      textAnchor: {
        quote: "Trecho da equação γ",
        rects: [[0.02, 0.02, 0.11, 0.04], [0.02, 0.08, 0.08, 0.1]],
      },
    }, {
      id: 2,
      findingId: 7,
      kind: "Retângulo",
      page: 2,
      points: [[0.88, 0.90], [0.99, 0.99]],
    }, {
      id: 3,
      findingId: 8,
      kind: "Retângulo",
      page: 1,
      points: [[0, 0], [1, 1]],
    }],
  };

  const annotated = await exports.annotated(bytes, source, review);
  const annotatedPages = await inspectPages(t, await annotated.arrayBuffer());
  assert.match(contents(annotatedPages.slice(2)), /R-07.*Respondido.*Lúcia Gonçalves.*ação Ø γ/u);
  assert.equal(contents(annotatedPages.slice(0, 2)), "ORIGINAL 1 ORIGINAL 2");

  const standalone = await exports.report(source, review);
  const reportPages = await inspectPages(t, await standalone.arrayBuffer());
  assert.ok(reportPages.length > 2);
  assert.equal(annotatedPages.length, reportPages.length + 2);
  assert.equal(contents(annotatedPages.slice(2)), contents(reportPages));
  assert.doesNotMatch(contents(reportPages), /ORIGINAL/);
  assert.match(contents(reportPages), /Trecho citado · Trecho da equação γ/u);
  assert.match(contents(reportPages), /R-07 · Página 2.*Referências no PDF.*Página 1 · região selecionada — Tabela C35.*Página 2 — Trecho com C30/u);
  assert.equal((contents(reportPages).match(/R-07/g) ?? []).length, 1);
  assert.match(contents(reportPages), /Linha 110.*Resposta final com ação, Ø e γ/u);
  assert.match(contents(reportPages), /preliminar do projetista.*Respondido → Verificado.*Verificado → Aberto.*Faltou revisar o corte.*Resposta final/u);
  assert.match(contents(reportPages), /Autor original: Lúcia Gonçalves · 29\/11\/2026.*12:20 UTC/u);
  assert.match(contents(reportPages), /Autoria da resposta: Bruno Alves · 29\/11\/2026.*14:30 UTC/u);
  assert.match(contents(reportPages), /Autor original: Autor não informado · Data não registrada/u);
  assert.match(contents(reportPages), /Autoria da resposta: Autor não informado · Data não registrada/u);
  const withoutPageTitles = contents(reportPages).replaceAll("RevisaStruct · Apontamentos", "");
  assert.ok(withoutPageTitles.replaceAll(" ", "").includes("PalavraSemEspaços".repeat(65)));
  assert.match(contents(reportPages), /Última resposta no relatório/u);

  const crops = await Promise.all(reportPages.map(({ page }) => page.getOperatorList()));
  const images = crops.flatMap(({ fnArray, argsArray }) =>
    argsArray.filter((_, i) => fnArray[i] === OPS.paintImageXObject),
  );
  assert.equal(images.length, 6, "dois recortes do grupo, visão geral, dois detalhes e uma linha rasterizada");
  const [first, second, overview, start, end] = images;
  assert.ok([first, second, start, end].every(([, width]) => width < overview[1]),
    "marcas distantes e extremos da marca extensa ficam em recortes de menor área");
  assert.match(contents(reportPages), /Visão geral da página 1 · 1\/3/u);
  assert.match(contents(reportPages), /Recorte da página 1 · 2\/3.*Recorte da página 1 · 3\/3/u);
  assert.doesNotMatch(contents(reportPages), /Marca gráfica fora da fonte/);
  for (const { page, items } of reportPages) {
    for (const { transform: [, , , , x, y], width, height } of items) {
      assert.ok(x >= 35 && x + width <= page.view[2] - 35, "texto respeita margens laterais");
      assert.ok(y >= 22 && y + height <= page.view[3] - 25, "texto respeita margens verticais");
    }
  }
});

test("relatório avulso sem apontamentos explica o estado vazio", async (t) => {
  t.mock.method(globalThis, "fetch", async (path) => new Response(await readFile(new URL(
    "../node_modules/pdfjs-dist/standard_fonts/" + String(path).split("/").at(-1),
    import.meta.url,
  ))));
  globalThis.window = { PDFLib };
  t.after(() => delete globalThis.window);
  const review = { name: "Revisão vazia", findings: [], marks: [] };
  const out = await exports.report(undefined, review);
  const pages = await inspectPages(t, await out.arrayBuffer());
  assert.equal(pages.length, 1);
  assert.match(contents(pages), /Nenhum apontamento nesta revisão/u);
  const commented = await exports.annotated(await testPdf(), undefined, review);
  const originalPages = await inspectPages(t, await commented.arrayBuffer());
  assert.equal(contents(originalPages), "ORIGINAL 1 ORIGINAL 2");
});

test("relatório conserva o apontamento e identifica a página se o recorte falhar", async (t) => {
  t.mock.method(globalThis, "fetch", async (path) => new Response(await readFile(new URL(
    "../node_modules/pdfjs-dist/standard_fonts/" + String(path).split("/").at(-1),
    import.meta.url,
  ))));
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  globalThis.window = { PDFLib };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const source = { async getPage() { return {
    getViewport: () => ({ width: 620, height: 480 }),
    render: () => ({ promise: Promise.reject(Error("Falha simulada no rasterizador")) }),
  }; } };
  const review = {
    name: "Prancha.pdf",
    findings: [{ id: 1, page: 2, status: "Aberto", author: "Ana", comment: "Conferir a ancoragem.", reply: "" }],
    marks: [{ id: 1, findingId: 1, kind: "Nota", page: 2, points: [[.2, .3]] }],
  };
  const out = await exports.report(source, review);
  const pages = await inspectPages(t, await out.arrayBuffer());
  assert.match(contents(pages), /R-01 · Página 2.*Recorte indisponível na página 2.*Conferir a ancoragem/u);
});

test("PDF filtrado preserva os rótulos das folhas físicas 3 e 12 na nova ordem", async (t) => {
  globalThis.window = { PDFLib };
  t.after(() => delete globalThis.window);
  const original = await PDFLib.PDFDocument.create();
  for (let number = 1; number <= 12; number++) {
    original.addPage().drawText("FOLHA " + number, { x: 32, y: 420 });
  }
  original.catalog.set(PDFLib.PDFName.of("PageLabels"), original.context.obj({
    Nums: [
      0, { S: PDFLib.PDFName.of("D"), P: PDFLib.PDFHexString.fromText("PL-") },
      11, { P: PDFLib.PDFHexString.fromText("Prancha 12 · revisão") },
    ],
  }));
  const bytes = await original.save();
  const source = await loadPdf(t, bytes);
  const review = { name: "Pranchas.pdf", findings: [], marks: [] };
  const output = await exports.annotated(bytes, source, review, { pages: [3, 12] });
  const outputBytes = new Uint8Array(await output.arrayBuffer());
  const pdf = await loadPdf(t, outputBytes);
  assert.deepEqual(await pdf.getPageLabels(), ["PL-3", "Prancha 12 · revisão"]);
  const pages = await inspectPages(t, outputBytes);
  assert.equal(contents(pages), "FOLHA 3 FOLHA 12");
  assert.equal((await source.getPageLabels())[2], "PL-3");
  assert.equal(source.numPages, 12);
});

test("usa um raster por sequência A4 e recorta diretamente folhas grandes ou sem cache", async (t) => {
  t.mock.method(globalThis, "fetch", async (path) => new Response(await readFile(new URL(
    "../node_modules/pdfjs-dist/standard_fonts/" + String(path).split("/").at(-1), import.meta.url,
  ))));
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  globalThis.window = { PDFLib };
  t.after(() => { delete globalThis.document; delete globalThis.window; });

  const calls = [];
  let fullA4 = 0;
  const source = { async getPage(number) {
    const [width, height] = number === 1 ? [595, 842] : [3370, 2384];
    return {
      getViewport: ({ scale }) => ({ width: width * scale, height: height * scale }),
      render: ({ canvasContext, viewport }) => {
        const full = canvasContext.canvas.width === viewport.width && canvasContext.canvas.height === viewport.height;
        calls.push([number, full ? "folha" : "recorte"]);
        if (full && number === 1 && ++fullA4 === 2)
          return { promise: Promise.reject(Error("Falha no raster integral")) };
        canvasContext.fillStyle = "#f8f8f8";
        canvasContext.fillRect(0, 0, canvasContext.canvas.width, canvasContext.canvas.height);
        return { promise: Promise.resolve() };
      },
    };
  } };
  const sequence = [1, 1, 2, 2, 1, 1];
  const review = {
    name: "Folhas.pdf",
    findings: sequence.map((page, i) => ({ id: i + 1, page, status: "Aberto", author: "", comment: "", reply: "" })),
    marks: sequence.map((page, i) => ({ id: i + 1, findingId: i + 1, kind: "Nota", page, points: [[.2 + i / 10, .3]] })),
  };
  const report = await exports.report(source, review);
  assert.deepEqual(calls, [[1, "folha"], [2, "recorte"], [2, "recorte"], [1, "folha"], [1, "recorte"], [1, "recorte"]]);
  const pages = await inspectPages(t, await report.arrayBuffer());
  assert.match(contents(pages), /R-01.*R-06/u);
  assert.doesNotMatch(contents(pages), /Recorte indisponível/u);
});
