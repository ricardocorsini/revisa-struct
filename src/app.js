import {
  kinds,
  statuses,
  ref,
  pack,
  unpack,
  paint,
  hitMark,
  createReview,
  validateReview,
  appendMarks,
  defaultStyle,
  validStyle,
} from "./review.js";
import { createThumbnails } from "./thumbnails.js";
import { anchoredScroll, clampZoom, connectViewport, viewScale } from "./viewport-controls.js";
import { queryTerm, searchDocument } from "./text-search.js";
import { outlineList, outlinePage, pageLabel } from "./document-navigation.js";
import { createRenderSlot, rasterScale, releaseCanvas } from "./render-jobs.js";
import { createRenderFeedback } from "./render-feedback.js";
import { createPagePairs } from "./page-pairs.js";
import { linkedViewportPose, linkedViewportScale } from "./linked-viewports.js";
import { identifyComparedPdf } from "./comparison-evidence.js";
import { connectComparisonEvidence } from "./comparison-evidence-panel.js";
import { filterFindings, findingAuthors, findingLocation, primaryFindingLocation } from "./finding-list.js";
import { connectCustomFields } from "./custom-fields-panel.js";
import { connectReferencePanel } from "./reference-panel.js";
import {
  adjustedPoints,
  clamp,
  handleAt,
  paintSelection,
  pointerTolerance,
  selectionHandles,
} from "./mark-edit.js";
import { linkMark, releaseMarks, startFinding } from "./mark-groups.js";
import { createCalloutBox } from "./callout.js";
import { createReviewHistory, snapshotReview } from "./review-history.js";
import { selectedTextGeometry, textRange } from "./text-anchor.js";
import { choose, deliver } from "./io.js";
import { createDraftTracker, draftKey, getDraftStore, reviewWithDraftText } from "./drafts.js";
import { annotated, report } from "./export.js";
import { connectExportDialog } from "./export-dialog.js";
import { placeModel } from "./library.js";
import { connectLibrary } from "./library-panel.js";
import {
  creationBy, describeAttribution, formatUtcDate, interventionLabels, recordIntervention,
} from "./authorship.js";
import { connectReviewerProfile } from "./reviewer-profile.js";
import { appendFindingReply, changeFindingStatus, findingConversation } from "./finding-conversation.js";
import { toolShortcut } from "./keyboard-tools.js";
import { connectWorkspaceLayout } from "./workspace-layout.js";
import {
  describeCalibration, describeMeasurement, formatMeasurement, formatScale, measureDistance, measurementKind,
  nextCalibration, pageDistance,
} from "./measurement.js";
const pdfModule = "/vendor/pdfjs/pdf.min.mjs";
const pdfjs = await import(/* @vite-ignore */ pdfModule);
pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
const $ = (id) => document.getElementById(id);
const message = (s) => ($("message").textContent = s);
function draftStatus(text) {
  $("draft-status").textContent = text;
  $("draft-status").hidden = !text;
}
const draftStore = getDraftStore();
const drafts = createDraftTracker(draftStore, draftStatus);
const chooseExport = connectExportDialog($("export-dialog"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) drafts.checkpoint();
});
const thumbnails = createThumbnails($("thumbnail-list"), (page) => show(page));
let navigation = null, pageLabels, outlineRequest = 0;

function navigationToggle(mode) {
  return mode ? $("toggle-" + mode) : null;
}
function setNavigation(mode, moveFocus = false) {
  const previous = navigation;
  navigation = mode;
  $("document-navigation").hidden = !mode;
  $("thumbnail-list").hidden = mode !== "thumbnails";
  $("outline-list").hidden = mode !== "outline";
  $("toggle-thumbnails").setAttribute("aria-expanded", String(mode === "thumbnails"));
  $("toggle-outline").setAttribute("aria-expanded", String(mode === "outline"));
  thumbnails.setVisible(mode === "thumbnails");
  if (moveFocus) {
    if (mode) {
      layout.select("document");
      $("document-navigation").focus();
    } else navigationToggle(previous)?.focus();
  }
}
$("toggle-thumbnails").onclick = () =>
  setNavigation(navigation === "thumbnails" ? null : "thumbnails", true);
$("toggle-outline").onclick = () =>
  setNavigation(navigation === "outline" ? null : "outline", true);

function updatePageLabel() {
  const label = pageLabel(pageLabels, pageNo);
  $("page-label").textContent = label ? "Rótulo " + label : "";
  $("page-label").hidden = !label;
}

function loadNavigation(source) {
  pageLabels = null;
  updatePageLabel();
  if (navigation === "outline") setNavigation(null);
  $("toggle-outline").hidden = true;
  $("outline-list").replaceChildren();
  source.getPageLabels().then((labels) => {
    if (doc !== source) return;
    pageLabels = labels;
    thumbnails.setLabels(labels);
    updatePageLabel();
    refreshPairs();
  }).catch(() => {});
  source.getOutline().then((items) => {
    if (doc !== source || !items?.length) return;
    const tree = outlineList(items, async (dest) => {
      const request = ++outlineRequest;
      const page = await outlinePage(source, dest);
      if (doc !== source || request !== outlineRequest) return;
      if (page) show(page);
      else message("Destino indisponível no PDF.");
    });
    $("outline-list").append(tree);
    $("toggle-outline").hidden = false;
  }).catch(() => {});
}
const marksLayer = $("marks");
const nextMarkStyles = new Map();
let doc,
  bytes,
  review,
  pageNo = 1,
  selected = null,
  sourcePath,
  findingFocus,
  drawing,
  activeMarkId = null,
  styleTarget,
  editingMark,
  pointerId,
  drawingTarget,
  placement,
  placementPreview,
  editingField,
  pendingGroup,
  history = createReviewHistory(),
  busy = false;
let width = 0,
  height = 0,
  ready = false,
  displayedPage = 0,
  appliedZoom = 1,
  pendingZoom,
  zoomFrame;
let measurementSheet, pickingCalibration = false, pickedCalibration;
const viewerScroll = $("scroll");
const layout = connectWorkspaceLayout({
  body: document.body, split: $("workspace-panes"), switcher: $("workspace-views"),
  panels: { document: $("viewer"), findings: $("finding-panel"), comparison: $("comparison") },
  viewer: viewerScroll, compared: $("other-scroll"),
});
function revealInCompact(view, focus) {
  if (layout.compact) layout.select(view, focus);
}
const pageRender = createRenderSlot();
const comparisonRender = createRenderSlot();
const pageFeedback = createRenderFeedback($("page-render-status"));
const comparisonFeedback = createRenderFeedback($("comparison-render-status"));
const references = connectReferencePanel({
  currentPage: () => pageNo,
  pageCount: () => doc.numPages,
  ready: () => ready,
  navigate(location) {
    revealInCompact("document", viewerScroll);
    focusLocation(location);
  },
  goHome(finding) {
    revealInCompact("document", viewerScroll);
    focusLocation(primaryFindingLocation(finding, primaryMark(finding)));
  },
  commit(finding, items) {
    finishField();
    remember();
    if (items.length) finding.references = items;
    else delete finding.references;
    changed();
    list();
  },
  message,
  beforePick() {
    cancelPointer();
    if (placement) cancelPlacement();
    revealInCompact("document", viewerScroll);
    if (layout.compact) message("Arraste na folha para delimitar a região. Depois volte a Apontamentos para salvar.");
  },
  captureChanged() {
    viewportCursor();
    updateTextAction();
  },
});
const reviewer = connectReviewerProfile({
  beforeOpen() {
    finishField();
    cancelPointer();
    references.cancelPicking();
  },
  message,
});
const viewportCursor = connectViewport({
  area: viewerScroll,
  paper: $("paper"),
  tool: () => references.picking ? "" : $("tool").value,
  canPanTouch: () => !references.picking && $("tool").value === "Ler" && !placement,
  hasDocument: () => Boolean(doc && !busy),
  currentZoom: () => pendingZoom?.scale ?? appliedZoom,
  cancelDrawing() {
    cancelPointer();
    references.cancelPicking();
    placementPreview = null;
    if (ready) refreshMarks();
  },
  zoom(scale, anchor) {
    if (displayedPage !== pageNo) return;
    incomingView.base = null;
    scale = setCustomZoom("zoom", "custom-zoom", scale);
    pendingZoom = { page: pageNo, scale, anchor };
    if (!zoomFrame) zoomFrame = requestAnimationFrame(() => {
      zoomFrame = 0;
      if (pendingZoom?.page === pageNo) show(pageNo);
    });
  },
});
for (const k of kinds) $("tool").add(new Option(k, k));
for (const s of statuses) $("filter").add(new Option(s, s));
const replyDrafts = new Map();
const hasUnsentReply = () => review?.findings.some(({ id }) => replyDrafts.get(id)?.trim());
const statusActions = $("finding-status-actions").querySelectorAll("[data-status]");
let operationFocus;
async function run(fn) {
  if (busy) return;
  const opener = document.activeElement;
  cancelPointer();
  references.cancelPicking();
  finishField();
  customFields.finishValue();
  busy = true;
  document.body.classList.add("busy");
  document.querySelector("main").inert = true;
  try {
    await fn();
  } catch (e) {
    message("Falha: " + e.message);
  } finally {
    busy = false;
    document.body.classList.remove("busy");
    document.querySelector("main").inert = false;
    const target = operationFocus ?? opener;
    operationFocus = null;
    if (target?.isConnected && !target.closest("[hidden], [inert]") && !target.matches(":disabled"))
      target.focus({ preventScroll: true });
  }
}
function pendingText() {
  return editingField && editingField.element.value !== editingField.record[editingField.key];
}
function scheduleDraft() {
  if (history.dirty || pendingText() || customFields.pendingValue()) {
    drafts.schedule(() => customFields.withDraftValue(reviewWithDraftText(review, editingField && {
      ...editingField, value: editingField.element.value,
    }, reviewer.name)));
  } else drafts.clear();
}
function changed() {
  $("name").textContent = review.name + (history.dirty ? " •" : "");
  scheduleDraft();
}
function remember(state = snapshotReview(review)) {
  history.record(state);
}
const customFields = connectCustomFields({
  readReview: () => review,
  commitDefinitions(change) {
    finishField();
    remember();
    Object.assign(review, change);
    changed();
    selectFinding(review.findings.find(({ id }) => id === selected), selectedMark() ?? undefined);
  },
  commitValue(finding, change) {
    finishField();
    remember();
    Object.assign(finding, change);
    changed();
    list();
  },
  draftChanged: scheduleDraft,
  filterChanged: list,
  message,
});
function primaryMark(finding) {
  return review.marks.find(
    (mark) => mark.findingId === finding.id && mark.page === finding.page,
  );
}
function currentMarks() {
  if (selected === null) return [];
  return review.marks.filter(
    (mark) => mark.findingId === selected && mark.page === pageNo,
  );
}
function refreshFindingMarks() {
  const marks = currentMarks();
  const select = $("finding-mark");
  select.replaceChildren(
    ...marks.map((mark) => new Option(mark.kind + " · " + mark.id, mark.id)),
  );
  const active = marks.find(({ id }) => id === activeMarkId) ?? marks[0];
  if (active) {
    activeMarkId = active.id;
    select.value = String(active.id);
  }
  if (selected !== null) {
    $("itemTitle").textContent = ref(selected) + (active ? " · " + active.kind : "");
  }
  $("finding-marks").hidden = !marks.length;
  refreshGroupControls();
  refreshQuotes();
}
function refreshQuotes() {
  const container = $("finding-quotes");
  const marks = selected === null ? [] :
    review.marks.filter(({ findingId, textAnchor }) => findingId === selected && textAnchor);
  container.hidden = !marks.length;
  $("quote-list").replaceChildren(...marks.map(({ page, textAnchor }) => {
    const item = document.createElement("li");
    const quote = document.createElement("blockquote");
    item.textContent = "Página " + page;
    quote.textContent = textAnchor.quote;
    item.append(quote);
    return item;
  }));
}
function refreshAttribution(finding) {
  $("finding-created").textContent = "Criação · " + formatUtcDate(finding.createdAt);
  const last = $("last-intervention");
  const event = finding.events?.at(-1);
  last.hidden = !event;
  if (event) {
    last.textContent = "Última intervenção · " + interventionLabels[event.field] + " · " +
      describeAttribution(event.author, event.at);
  }
}

function refreshFindingConversation(finding) {
  refreshAttribution(finding);
  $("status").textContent = finding.status;
  for (const action of statusActions) {
    const target = action.dataset.status;
    action.disabled = target === finding.status ||
      (finding.status === "Verificado" && target === "Respondido");
  }
  const entries = findingConversation(finding);
  const list = $("conversation-list");
  list.hidden = !entries.length;
  list.replaceChildren(...entries.map((entry) => {
    const item = document.createElement("li");
    const reply = entry.field === "reply";
    const heading = document.createElement("strong");
    heading.textContent = reply ? "Resposta" : entry.previous + " → " + entry.value;
    if (entry.sourceFindingId) heading.textContent += " · " + ref(entry.sourceFindingId);
    const byline = document.createElement("p");
    byline.className = "attribution";
    byline.textContent = describeAttribution(entry.author, entry.at);
    item.append(heading, byline);
    if (reply || entry.reason) {
      const text = document.createElement(reply ? "blockquote" : "p");
      text.className = "conversation-text";
      text.textContent = reply ? entry.value : entry.reason;
      item.append(text);
    }
    if (entry.evidence) {
      const label = document.createElement("p");
      label.className = "comparison-evidence-label";
      label.textContent = entry.evidence.name + " · p. " + entry.evidence.page +
        (entry.evidence.region ? " · Região" : " · Página inteira");
      const open = document.createElement("button");
      open.type = "button";
      open.textContent = "Ver evidência";
      open.onclick = () => openComparisonEvidence(finding, entry.evidence);
      item.append(label, open);
    }
    return item;
  }));
  updateVerification(finding);
}

function selectFinding(finding, mark = finding && primaryMark(finding)) {
  finishField();
  selected = finding?.id ?? null;
  activeMarkId = mark?.id ?? null;
  const target = $("mark-target").options[2];
  target.textContent = finding
    ? "Adicionar a " + ref(finding.id)
    : "Apontamento selecionado";
  target.disabled = !finding;
  if (!finding && $("mark-target").value === "selected")
    $("mark-target").value = "new";
  $("editor").hidden = !finding;
  if (finding) {
    for (const key of ["author", "comment"]) $(key).value = finding[key];
    $("reply").value = replyDrafts.get(finding.id) ?? "";
    $("send-reply").disabled = !$("reply").value.trim();
    refreshFindingConversation(finding);
  } else updateVerification(null);
  customFields.renderEditor(finding);
  refreshFindingMarks();
  references.setFinding(finding);
  list();
}
function readFindingFilters() {
  const author = $("finding-author").value;
  const page = $("finding-page");
  const status = $("filter").value;
  return {
    query: $("finding-search").value,
    author: author ? author.slice(1) : null,
    page: page.value ? page.valueAsNumber : null,
    status: status === "Todas" ? null : status,
    sort: $("finding-sort").value,
    ...customFields.filters(),
  };
}

function resetFindingFilters(reload = false) {
  for (const id of ["finding-search", "finding-page", "finding-author"]) $(id).value = "";
  $("filter").value = "Todas";
  customFields.resetFilters(reload);
}

function refreshFindingAuthors() {
  const select = $("finding-author");
  const previous = select.value;
  const options = findingAuthors(review.findings).map(
    (name) => new Option(name || "Sem autor", "=" + name),
  );
  // Preserve the selected filter if edits remove its last matching author.
  if (previous && !options.some(({ value }) => value === previous)) {
    options.push(new Option(previous.slice(1) || "Sem autor", previous));
  }
  select.replaceChildren(new Option("Todos", ""), ...options);
  select.value = previous;
}

function navigateToFinding(finding, requestedPage) {
  const { reference, ...location } = findingLocation(finding, review.marks, requestedPage ?? finding.page);
  selectFinding(finding);
  if (reference) references.visit(reference);
  else {
    references.setActive();
    focusLocation(location);
  }
}

function focusLocation(location) {
  finishField();
  findingFocus = { id: selected, ...location };
  show(location.page);
}

function applyFindingFocus() {
  const focus = findingFocus;
  findingFocus = null;
  if (!focus || focus.id !== selected || focus.page !== pageNo) return;
  const area = $("scroll");
  if (!focus.point) {
    area.scrollTo({ left: 0, top: 0 });
    return;
  }
  const [x, y] = focus.point;
  const viewport = area.getBoundingClientRect();
  const paper = $("paper").getBoundingClientRect();
  area.scrollTo({
    left: area.scrollLeft + paper.left - viewport.left + width * x - area.clientWidth / 2,
    top: area.scrollTop + paper.top - viewport.top + height * y - area.clientHeight / 2,
  });
}

function list() {
  const focused = document.activeElement?.closest("#list [data-finding-id]")?.dataset.findingId;
  const columnOffset = $("list").querySelector(".custom-column-scroll")?.scrollLeft ?? 0;
  refreshFindingAuthors();
  const filters = readFindingFilters();
  const findings = filterFindings(review.findings, review.marks, filters);
  const total = review.findings.length;
  const noun = total === 1 ? "apontamento" : "apontamentos";
  $("finding-count").textContent = findings.length + " de " + total + " " + noun;
  $("clear-finding-filters").disabled = !(
    filters.query || filters.author !== null || filters.page !== null || filters.status !== null ||
    filters.customFilters.length
  );
  $("list").replaceChildren();
  $("undo").disabled = !history.canUndo;
  $("redo").disabled = !history.canRedo;
  if (!findings.length) {
    const p = document.createElement("p");
    p.textContent = total
      ? "Nenhum apontamento corresponde aos filtros."
      : "Nenhum apontamento nesta revisão.";
    $("list").append(p);
  }
  customFields.renderFindings($("list"), findings, (finding) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.findingId = String(finding.id);
    b.textContent =
      ref(finding.id) +
      " · p. " +
      (filters.page ?? finding.page) +
      " · " +
      finding.status +
      (finding.comment ? " — " + finding.comment.slice(0, 80) : "");
    b.classList.toggle("active", finding.id === selected);
    b.setAttribute("aria-pressed", String(finding.id === selected));
    b.onclick = (event) => {
      navigateToFinding(finding, filters.page);
      if (event.detail === 0) {
        revealInCompact("findings");
        $("comment").focus();
      }
    };
    return b;
  });
  const columns = $("list").querySelector(".custom-column-scroll");
  if (columns) columns.scrollLeft = columnOffset;
  if (focused !== undefined)
    ($("list").querySelector(`[data-finding-id="${focused}"]`) ?? $("finding-search")).focus({ preventScroll: true });
}
function refreshMarks() {
  const c = marksLayer;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, c.width, c.height);
  for (const mark of review.marks) {
    if (mark.page === pageNo) {
      const visible = editingMark?.original === mark ? editingMark.preview : mark;
      paint(ctx, visible, c.width, c.height);
    }
  }
  if ($("tool").value === "Selecionar") {
    const mark = editingMark?.preview ?? selectedMark();
    if (selected !== null) {
      for (const other of currentMarks()) {
        if (other.id !== mark?.id) paintSelection(ctx, other, width, height, false);
      }
    }
    if (mark) paintSelection(ctx, mark, width, height);
  }
  if (drawing) paint(ctx, drawing, c.width, c.height);
  if (placementPreview) {
    for (const mark of placementPreview) {
      paint(
        ctx,
        {
          ...mark,
          findingId: review.lastFindingId + 1,
          style: { ...mark.style, opacity: mark.style.opacity * 0.6 },
        },
        c.width,
        c.height,
      );
    }
  }
}
async function show(n) {
  if (!doc) return;
  const job = pageRender.start();
  outlineRequest++;
  const source = doc;
  ready = false;
  deferredMeasurementResize = false;
  updateTextAction();
  cancelPointer();
  pickingCalibration = false;
  updateMeasurementControls();
  placementPreview = null;
  renderedText = null;
  $("find-overlay").replaceChildren();
  pageNo = Math.min(Math.max(1, Math.round(Number(n) || 1)), source.numPages);
  const number = pageNo;
  references.refreshPage();
  if (pendingZoom?.page !== number) pendingZoom = null;
  if (incomingView.base?.page !== number) incomingView.base = null;
  thumbnails.setPage(number);
  if (findingFocus?.page !== number) findingFocus = null;
  refreshFindingMarks();
  $("page").value = number;
  updatePageLabel();
  $("prev").disabled = number <= 1;
  $("next").disabled = number >= source.numPages;
  syncComparisonPage();

  const feedback = pageFeedback.start("Renderizando página " + number + "…");
  let canvas;
  try {
    const page = await source.getPage(number);
    if (!job.active) return;
    const base = page.getViewport({ scale: 1 });
    const zoom = viewScale($("zoom").value, base, {
      width: viewerScroll.clientWidth,
      height: viewerScroll.clientHeight,
    });
    const requestedZoom = pendingZoom;
    const css = page.getViewport({ scale: zoom });
    const px = rasterScale(css.width, css.height, devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: zoom * px });
    canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await job.wait(page.render({ canvasContext: canvas.getContext("2d"), viewport }));
    if (!job.active) return;

    const paper = $("paper");
    const text = document.createElement("div");
    text.className = "textLayer";
    text.style.setProperty("--total-scale-factor", zoom * page.userUnit);
    text.style.setProperty("--scale-round-x", "1px");
    text.style.setProperty("--scale-round-y", "1px");
    const textLayer = new pdfjs.TextLayer({
      textContentSource: page.streamTextContent(),
      container: text,
      viewport: css,
    });
    await job.wait(textLayer, textLayer.render());
    if (!job.active) return;

    width = css.width;
    height = css.height;
    measurementSheet = { width: base.width, height: base.height };
    const old = $("pageCanvas");
    canvas.id = "pageCanvas";
    old.replaceWith(canvas);
    releaseCanvas(old);
    const marks = marksLayer;
    paper.querySelector(".textLayer")?.remove();
    marks.before(text);
    for (const el of [canvas, marks, paper]) {
      el.style.width = width + "px";
      el.style.height = height + "px";
    }
    marks.width = canvas.width;
    marks.height = canvas.height;
    refreshMarks();
    ready = true;
    updateMeasurementControls();
    displayedPage = number;
    appliedZoom = zoom;
    if (requestedZoom && requestedZoom === pendingZoom) {
      scrollView("base", requestedZoom.anchor);
      pendingZoom = null;
    }
    applyFindingFocus();
    references.paint();
    updateTextAction();
    renderedText = { page: number, divs: textLayer.textDivs };
    paintSearch();
    finishLinkedView("base", "base");
  } catch (error) {
    if (job.active) message("Falha ao exibir página: " + error.message);
  } finally {
    pageFeedback.finish(feedback);
    if (canvas && !canvas.isConnected) releaseCanvas(canvas);
  }
}
function reviewPageError(data, pages) {
  const outsidePdf = ({ page }) => page > pages;
  if (data.measurementCalibrations?.some(outsidePdf))
    return "A revisão contém calibração para uma página que não existe no PDF.";
  if (data.findings.some(({ references }) => references?.some(outsidePdf)))
    return "A revisão contém uma referência para uma página que não existe no PDF.";
  if (data.findings.some(outsidePdf) || data.marks.some(outsidePdf))
    return "A revisão indica uma página que não existe no PDF.";
  return "";
}

function chooseDraft(record) {
  const dialog = $("draft-recovery");
  const checkpoint = new Date(record.updatedAt).toLocaleString("pt-BR");
  $("draft-recovery-description").textContent = record.review.name +
    " · último checkpoint em " + checkpoint + ".";
  dialog.returnValue = "cancel";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

async function load(input) {
  const pendingReply = hasUnsentReply();
  if (
    !input ||
    ((history.dirty || pendingReply) && !confirm(pendingReply
      ? "Descartar as respostas não adicionadas e outras alterações não salvas?"
      : "Descartar as alterações que ainda não foram salvas?"))
  )
    return;
  const saved = input.name.toLowerCase().endsWith(".revisa");
  const data = saved
    ? unpack(input.bytes)
    : { pdf: input.bytes, review: createReview(input.name) };
  const next = await pdfjs.getDocument({
    data: data.pdf.slice(),
    isEvalSupported: false,
    cMapUrl: "/vendor/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    wasmUrl: "/vendor/pdfjs/wasm/",
  }).promise;
  const invalidPage = reviewPageError(data.review, next.numPages);
  if (invalidPage) {
    await next.destroy();
    throw Error(invalidPage);
  }
  let key, record, recovered, draftError;
  try {
    key = await draftKey(input.bytes, saved, draftStore.fingerprint);
    record = key !== drafts.key ? await drafts.read(key) : null;
    if (record) {
      validateReview(record.review);
      if (record.version !== 1 || typeof record.stamp !== "string" ||
          !Number.isFinite(Date.parse(record.updatedAt)) || reviewPageError(record.review, next.numPages))
        throw Error("Rascunho incompatível.");
    }
  } catch {
    record = null;
    draftError = "Rascunho local indisponível para este arquivo.";
  }
  if (record) {
    const action = await chooseDraft(record);
    if (action === "restore") {
      data.review = record.review;
      recovered = record;
    } else if (action === "discard") {
      if ((await drafts.discard(key, record.stamp)) === false)
        draftError = "Não foi possível remover o rascunho local.";
    } else {
      await next.destroy();
      return;
    }
  }
  if ((await drafts.clear()) === false)
    draftError = "Não foi possível remover o rascunho do documento anterior.";
  drafts.open(key, recovered?.stamp);
  draftStatus(draftError ?? (recovered ? "Rascunho local recuperado." : ""));
  clearSearch("Digite o texto a localizar.");
  $("query").value = "";
  const closingComparison = closeComparison();
  const old = doc;
  pageRender.cancel();
  releaseCanvas($("pageCanvas"));
  releaseCanvas($("marks"));
  $("paper").querySelector(".textLayer")?.remove();
  doc = next;
  displayedPage = 0;
  pendingZoom = null;
  thumbnails.setDocument(next);
  loadNavigation(next);
  bytes = data.pdf;
  review = data.review;
  sourcePath = saved ? null : input.path;
  history = createReviewHistory(50, { recovered: Boolean(recovered) });
  replyDrafts.clear();
  findingFocus = null;
  cancelPointer();
  resetFindingFilters(true);
  $("finding-page").max = doc.numPages;
  $("mark-target").value = "new";
  setTool("Ler");
  layout.select("document");
  $("name").textContent = review.name + (history.dirty ? " •" : "");
  $("total").textContent = "/ " + doc.numPages;
  $("page").max = doc.numPages;
  $("welcome").hidden = true;
  $("workspace").hidden = false;
  $("save").disabled = $("export").disabled = $("export-report").disabled = false;
  selectFinding(null);
  message("Documento aberto. Escolha uma ferramenta para marcar a página.");
  await Promise.all([show(1), old?.destroy(), closingComparison]);
  operationFocus = viewerScroll;
}
$("start").onclick = $("open").onclick = () =>
  run(async () => load(await choose($("file"))));
$("file").onchange = () =>
  run(async () => {
    const f = $("file").files[0];
    $("file").value = "";
    if (f)
      await load({
        name: f.name,
        bytes: new Uint8Array(await f.arrayBuffer()),
      });
  });
$("prev").onclick = () => show(pageNo - 1);
$("next").onclick = () => show(pageNo + 1);
$("page").onchange = (e) => show(e.target.value);
$("zoom").onchange = () => {
  incomingView.base = null;
  const anchor = linkEnabled() ? viewportCenterAnchor("base") : null;
  pendingZoom = anchor ? { page: pageNo, anchor } : null;
  show(pageNo);
};
let resizeTimer, lastScrollWidth, lastScrollHeight, deferredMeasurementResize = false;
function measurementGestureActive() {
  return pickingCalibration || drawing?.kind === measurementKind || editingMark?.original.kind === measurementKind;
}

function scheduleFitResize() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!["fit", "whole"].includes($("zoom").value)) return;
    if (measurementGestureActive()) deferredMeasurementResize = true;
    else show(pageNo);
  }, 120);
}

new ResizeObserver(() => {
  const { clientWidth, clientHeight } = viewerScroll;
  const widthChanged = clientWidth !== lastScrollWidth;
  const heightChanged = clientHeight !== lastScrollHeight;
  lastScrollWidth = clientWidth;
  lastScrollHeight = clientHeight;
  const mode = $("zoom").value;
  if (linkEnabled()) {
    if (widthChanged || heightChanged) {
      if (measurementGestureActive()) deferredMeasurementResize = true;
      else scheduleLinkedResize();
    }
    return;
  }
  if (!doc || !((mode === "fit" && widthChanged) ||
      (mode === "whole" && (widthChanged || heightChanged)))) return;
  scheduleFitResize();
}).observe(viewerScroll);
function mode() {
  const kind = $("tool").value;
  const selecting = kind === "Selecionar";
  const canDraw = kinds.includes(kind) && !placement;
  viewportCursor();
  $("drawing-options").hidden = !canDraw;
  $("placement-options").hidden = !placement;
  $("mark-width-label").hidden = !usesStrokeWidth(kind);
  $("callout-text-label").hidden = kind !== "Chamada";
  marksLayer.style.pointerEvents = canDraw || selecting || placement ? "auto" : "none";
  marksLayer.style.cursor = selecting ? "default" : "crosshair";
  updateTextAction();
  updateMeasurementControls();
}

function currentCalibration() {
  return review?.measurementCalibrations?.findLast(({ page }) => page === pageNo);
}

function calibrationFor(mark) {
  return review.measurementCalibrations?.find(({ id }) => id === mark.measurement.calibrationId);
}

function updateMeasurementControls() {
  if (deferredMeasurementResize && !measurementGestureActive()) {
    deferredMeasurementResize = false;
    if (linkEnabled()) scheduleLinkedResize();
    else scheduleFitResize();
  }
  const active = $("tool").value === measurementKind;
  $("measurement-options").hidden = !active;
  if (!active) return;
  const calibration = currentCalibration();
  const button = $("calibrate-page");
  button.disabled = !ready;
  button.setAttribute("aria-pressed", String(pickingCalibration));
  button.textContent = pickingCalibration ? "Cancelar seleção da cota" : calibration ? "Recalibrar folha" : "Calibrar folha";
  $("measurement-status").textContent = pickingCalibration ? "Arraste entre as extremidades de uma cota conhecida."
    : calibration ? describeCalibration(calibration) + ". Arraste para medir."
    : "Escala indefinida. Calibre a folha antes de medir.";
}

function showMeasurementPreview(measurement) {
  $("measurement-preview").textContent = measurement ? formatMeasurement(measurement) : "";
}

$("calibrate-page").onclick = () => {
  if (!ready) return;
  cancelPointer();
  references.cancelPicking();
  pickingCalibration = !pickingCalibration;
  updateMeasurementControls();
  if (pickingCalibration) viewerScroll.focus({ preventScroll: true });
};

const calibrationDialog = $("calibration-dialog");
const calibrationForm = $("calibration-form");
function openCalibration(points) {
  if (pageDistance(points, measurementSheet) <= .01) {
    message("Arraste entre dois pontos distintos da cota.");
    refreshMarks();
    return;
  }
  pickedCalibration = { page: pageNo, points, size: measurementSheet };
  calibrationForm.reset();
  $("calibration-preview").hidden = true;
  $("calibration-error").hidden = true;
  $("calibration-page").textContent = "Página " + pageNo +
    " · informe a distância real entre os dois pontos. As medições já registradas continuam com a escala usada na criação.";
  calibrationDialog.showModal();
}

function readCalibration(calibrations) {
  return nextCalibration(calibrations, {
    ...pickedCalibration,
    distance: $("calibration-distance").valueAsNumber,
    unit: $("calibration-unit").value,
    origin: $("calibration-origin").value,
  });
}

calibrationForm.oninput = () => {
  if (!pickedCalibration) return;
  const preview = $("calibration-preview");
  $("calibration-error").hidden = true;
  try {
    preview.textContent = "Escala " + formatScale(readCalibration(review.measurementCalibrations ?? []));
    preview.hidden = false;
  } catch {
    preview.hidden = true;
  }
};

calibrationForm.onsubmit = (event) => {
  event.preventDefault();
  if (!pickedCalibration) return;
  const calibrations = review.measurementCalibrations ?? [];
  let calibration;
  try {
    calibration = readCalibration(calibrations);
  } catch (error) {
    $("calibration-error").textContent = error.message;
    $("calibration-error").hidden = false;
    return;
  }
  finishField();
  remember();
  review.measurementCalibrations = [...calibrations, calibration];
  changed();
  calibrationDialog.close();
  message("Página " + calibration.page + " calibrada · " + describeCalibration(calibration) + ".");
};
$("calibration-cancel").onclick = () => calibrationDialog.close();
calibrationDialog.onclose = () => {
  pickedCalibration = null;
  pickingCalibration = false;
  updateMeasurementControls();
  refreshMarks();
  $("calibrate-page").focus({ preventScroll: true });
};

function usesStrokeWidth(kind) {
  return kind !== "Destaque" && kind !== "Nota";
}
function writeStyleInputs(prefix, style) {
  $(prefix + "-color").value = style.color.toLowerCase();
  $(prefix + "-width").value = style.width;
  $(prefix + "-opacity").value = Number((style.opacity * 100).toFixed(6));
}
function readStyleInputs(prefix, preservedWidth) {
  return {
    color: $(prefix + "-color").value,
    width: preservedWidth ?? $(prefix + "-width").valueAsNumber,
    opacity: $(prefix + "-opacity").valueAsNumber / 100,
  };
}
function setTool(kind, style = nextMarkStyles.get(kind) ?? defaultStyle(kind)) {
  cancelPointer();
  pickingCalibration = false;
  references.cancelPicking();
  placement = placementPreview = null;
  $("tool").value = kind;
  writeStyleInputs("mark", style);
  if (kinds.includes(kind)) nextMarkStyles.set(kind, style);
  $("callout-text").value = "";
  mode();
  if (review) refreshMarks();
}
$("tool").onchange = () => {
  const kind = $("tool").value;
  setTool(kind);
  if (kind === "Chamada")
    message("Clique no alvo para criar a chamada ou arraste do alvo até a posição da caixa.");
  else message("Ferramenta ativa · " + kind + ".");
};
function currentTool() {
  const kind = $("tool").value;
  const style = readStyleInputs("mark");
  return kinds.includes(kind) && validStyle(style) ? { kind, style } : null;
}
for (const id of ["mark-color", "mark-width", "mark-opacity"]) {
  $(id).oninput = () => {
    const tool = currentTool();
    if (tool) nextMarkStyles.set(tool.kind, tool.style);
  };
}
function modelSource() {
  if (!ready) return null;
  const marks = currentMarks();
  return marks.length && marks.every(({ textAnchor, measurement }) => !textAnchor && !measurement)
    ? { marks, size: { width, height } }
    : null;
}

function activeTextLayer() {
  return ready && !placement && !references.picking && $("tool").value === "Ler"
    ? $("paper").querySelector(".textLayer")
    : null;
}

function updateTextAction() {
  const selection = window.getSelection();
  const range = textRange(selection, activeTextLayer());
  $("comment-selection").disabled = !range || !selection.toString().trim();
}
document.addEventListener("selectionchange", updateTextAction);

const textAction = $("comment-selection");
textAction.onpointerdown = (event) => event.preventDefault();
textAction.onclick = () => {
  const selection = window.getSelection();
  const geometry = selectedTextGeometry(
    selection, activeTextLayer(), marksLayer.getBoundingClientRect(),
  );
  if (!geometry) return;
  if (commitMarks([{ kind: "Destaque", ...geometry }], "new")) {
    selection.removeAllRanges();
    updateTextAction();
    message("Trecho citado no apontamento " + ref(selected) + ".");
  }
};
function selectedMark() {
  return review.marks.find(({ id, page }) => id === activeMarkId && page === pageNo);
}
$("finding-mark").onchange = () => {
  cancelPointer();
  const mark = currentMarks().find(({ id }) => String(id) === $("finding-mark").value);
  if (mark) selectFinding(review.findings.find(({ id }) => id === selected), mark);
  refreshMarks();
};
const library = connectLibrary({
  canApply: () => !!doc,
  tool: currentTool,
  modelSource,
  use(item) {
    if (item.type === "preset") {
      setTool(item.kind, item.style);
      message(
        "Estilo “" +
          item.name +
          "” aplicado à próxima " +
          item.kind.toLowerCase() +
          ".",
      );
      return;
    }
    setTool("Ler");
    placement = item;
    $("placement-name").textContent =
      "Clique na página para posicionar “" + item.name + "”.";
    message("A composição será criada como um novo apontamento.");
    mode();
  },
});
function refreshGroupControls() {
  const mark = selectedMark();
  refreshSelectedStyle(mark);
  const calloutField = $("selected-callout-text");
  const isCallout = mark?.kind === "Chamada";
  $("selected-callout").hidden = !isCallout;
  if (isCallout && editingField?.element !== calloutField) calloutField.value = mark.text;
  const count = selected === null ? 0 :
    review.marks.filter(({ findingId }) => findingId === selected).length;
  $("mark-group").hidden = !mark && selected === null;
  $("mark-group-controls").hidden = !mark;
  $("group-summary").textContent = selected === null
    ? "Marca livre"
    : ref(selected) + " · " + count + (count === 1 ? " marca" : " marcas");
  const attribution = $("mark-attribution");
  attribution.hidden = !mark;
  if (mark) attribution.textContent = "Autoria da marca · " + describeAttribution(mark.author, mark.createdAt);
  const target = $("group-target");
  const previous = target.value;
  const destinations = review.findings.filter(({ id }) => id !== mark?.findingId);
  target.replaceChildren(
    new Option("Escolher apontamento", ""),
    ...destinations.map(({ id, comment }) =>
      new Option(ref(id) + (comment ? " · " + comment.slice(0, 54) : ""), id),
    ),
  );
  if (destinations.some(({ id }) => String(id) === previous)) target.value = previous;
  $("group-link").disabled = !target.value;
  $("group-release").hidden = !mark || mark.findingId === null;
  $("group-start").hidden = !mark || mark.findingId !== null;
  $("group-release-all").hidden = count <= 1;
}

function refreshSelectedStyle(mark) {
  if (mark === styleTarget) return;
  styleTarget = mark;
  $("selected-style").hidden = !mark;
  if (!mark) return;
  $("selected-style-kind").textContent = mark.kind + " · marca " + mark.id;
  const hidesWidth = !usesStrokeWidth(mark.kind);
  $("selected-mark-width-label").hidden = hidesWidth;
  $("selected-mark-width").disabled = hidesWidth;
  writeStyleInputs("selected-mark", mark.style ?? defaultStyle(mark.kind));
}

function applyGroupChange(state, markId, findingId, notice) {
  if (!state) return;
  cancelPointer();
  remember();
  Object.assign(review, state);
  changed();
  const mark = review.marks.find(({ id }) => id === markId);
  const finding = review.findings.find(({ id }) => id === findingId);
  selectFinding(finding, mark);
  refreshMarks();
  message(notice);
}

function describeFinding({ id, author, status, comment, reply, fieldValues }) {
  const values = (review.customFields ?? []).flatMap((field) => fieldValues?.[field.id]
    ? ["\n" + field.label + " · " + fieldValues[field.id]] : []);
  return ref(id) + " · " + status + (author ? " · " + author : "") +
    (comment ? "\nComentário: " + comment : "") +
    (reply ? "\nResposta: " + reply : "") + values.join("");
}

$("group-target").onchange = () => {
  $("group-link").disabled = !$("group-target").value;
};
$("group-link").onclick = () => {
  finishField();
  const mark = selectedMark();
  if (!mark) return;
  const plan = linkMark(review, mark.id, Number($("group-target").value));
  if (!plan) return;
  const target = ref(plan.target.id);
  const absorb = plan.source && !plan.conflicts.length
    ? " Os dados de " + ref(plan.source.id) + " foram reunidos em " + target + "."
    : "";
  const notice = "Marca vinculada a " + target + "." + absorb;
  if (!plan.conflicts.length) {
    applyGroupChange(plan.state, mark.id, plan.target.id, notice);
    return;
  }

  const dialog = $("group-conflict");
  pendingGroup = { plan, markId: mark.id, review };
  $("group-conflict-title").textContent = "Unir " + ref(plan.source.id) + " a " + target;
  $("group-conflict-content").textContent =
    describeFinding(plan.target) + "\n\n" + describeFinding(plan.source);
  dialog.returnValue = "cancel";
  dialog.showModal();
};
$("group-conflict").addEventListener("close", (event) => {
  const pending = pendingGroup;
  pendingGroup = null;
  if (!pending || pending.review !== review || event.target.returnValue !== "merge") return;
  const { plan, markId } = pending;
  applyGroupChange(
    plan.state, markId, plan.target.id, "Apontamentos unidos em " + ref(plan.target.id) + ".",
  );
});
$("group-release").onclick = () => {
  const mark = selectedMark();
  if (!mark || mark.findingId === null) return;
  applyGroupChange(
    releaseMarks(review, mark.findingId, mark.id), mark.id, null,
    "Marca solta. Os textos continuam em " + ref(mark.findingId) + ".",
  );
};
$("group-release-all").onclick = () => {
  if (selected === null) return;
  applyGroupChange(
    releaseMarks(review, selected), null, selected,
    "Grupo desfeito. As marcas ficaram livres e os textos continuam em " + ref(selected) + ".",
  );
};
$("group-start").onclick = () => {
  const mark = selectedMark();
  if (!mark) return;
  try {
    const next = startFinding(review, mark.id, creationBy(reviewer.name));
    if (next) applyGroupChange(
      next, mark.id, next.lastFindingId, "Apontamento " + ref(next.lastFindingId) + " criado.",
    );
  } catch (error) {
    message(error.message);
  }
};

$("save-mark-style").onclick = () => {
  const mark = selectedMark();
  if (mark) library.capturePreset(mark);
};
$("selected-style").onsubmit = (event) => {
  event.preventDefault();
  const mark = selectedMark();
  if (!mark || mark !== styleTarget) return;
  const current = mark.style ?? defaultStyle(mark.kind);
  const style = readStyleInputs("selected-mark", usesStrokeWidth(mark.kind) ? undefined : current.width);
  if (!validStyle(style)) {
    message("Informe uma aparência válida para a marca selecionada.");
    return;
  }
  if (
    current.color.toLowerCase() === style.color &&
    current.width === style.width &&
    current.opacity === style.opacity
  ) return;
  cancelPointer();
  finishField();
  remember();
  mark.style = style;
  changed();
  list();
  refreshMarks();
  message("Aparência aplicada à marca " + mark.id + ".");
};
function cancelPlacement() {
  if (!placement) return;
  setTool("Ler");
  message("Colocação cancelada.");
}
$("cancel-placement").onclick = cancelPlacement;
window.addEventListener("keydown", (event) => {
  if (!doc || busy || document.querySelector("dialog[open]")) return;
  if (event.key === "Escape") {
    if (verification.picking) {
      event.preventDefault();
      verification.cancel();
    } else if (references.cancelPicking()) event.preventDefault();
    else if (pickingCalibration) {
      event.preventDefault();
      cancelPointer();
      pickingCalibration = false;
      updateMeasurementControls();
      message("Seleção da cota cancelada.");
    }
    else if (placement) cancelPlacement();
    else if (pointerId !== undefined) {
      event.preventDefault();
      const editing = Boolean(editingMark);
      cancelPointer();
      message(editing ? "Ajuste cancelado." : "Marcação cancelada.");
    } else if (editingField) {
      event.preventDefault();
      const { element } = editingField;
      finishField(true);
      element.blur();
      message("Edição de texto cancelada.");
    } else if (navigation && ($("document-navigation").contains(event.target) ||
        navigationToggle(navigation) === event.target)) {
      event.preventDefault();
      setNavigation(null, true);
    } else if (layout.compact && layout.active !== "document" &&
        !event.target.matches?.("input, textarea, select") && !event.target.isContentEditable) {
      event.preventDefault();
      layout.select("document", $("show-document"));
    }
    return;
  }
  if (!references.picking && !verification.picking && !placement && pointerId === undefined) {
    const kind = toolShortcut(event, viewerScroll);
    if (kind) {
      event.preventDefault();
      setTool(kind);
      message("Ferramenta ativa · " + kind + ".");
      return;
    }
  }
  if (
    !(event.ctrlKey || event.metaKey) || event.altKey ||
    event.target.matches?.("input, textarea, select") || event.target.isContentEditable
  ) return;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  event.preventDefault();
  applyHistory(key === "y" || event.shiftKey ? "redo" : "undo");
});
function pagePoint(e) {
  const r = marksLayer.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
}

function capturePointer(e) {
  pointerId = e.pointerId;
  marksLayer.setPointerCapture(pointerId);
}

function endPointer() {
  const captured = pointerId;
  pointerId = undefined;
  drawing = editingMark = null;
  showMeasurementPreview(null);
  updateMeasurementControls();
  if (marksLayer.hasPointerCapture(captured))
    marksLayer.releasePointerCapture(captured);
  if ($("tool").value === "Selecionar") marksLayer.style.cursor = "default";
}

function cancelPointer() {
  if (pointerId === undefined) return;
  endPointer();
  if (ready) refreshMarks();
}

function beginMarkEdit(e, point) {
  const current = selectedMark();
  const handle = current && handleAt(selectionHandles(current), point, width, height);
  const ctx = marksLayer.getContext("2d");
  const tolerance = (pointerTolerance * marksLayer.width) / width;
  const mark = handle ? current : review.marks.findLast(
    (candidate) => candidate.page === pageNo && hitMark(ctx, candidate, point, tolerance),
  );
  const finding = mark && review.findings.find(({ id }) => id === mark.findingId);
  selectFinding(finding, mark);
  if (mark) {
    message("Marca " + mark.id + " selecionada · " + mark.kind + " · " +
      (finding ? ref(finding.id) : "Livre") + ".");
    if (mark.textAnchor) {
      message("Marca " + mark.id + " selecionada · Destaque vinculado ao texto.");
    } else {
      if (mark.measurement)
        message("Marca " + mark.id + " · " + describeMeasurement(mark.measurement, calibrationFor(mark)) + ".");
      editingMark = { original: mark, preview: mark, start: point, handle };
      capturePointer(e);
    }
  } else message("Nenhuma marca selecionada.");
  refreshMarks();
}

function updateMarkEdit(e) {
  const [x, y] = pagePoint(e);
  const { original, start, handle } = editingMark;
  const dx = x - start[0];
  const dy = y - start[1];
  const points = Math.hypot(dx * width, dy * height) < 3
    ? original.points
    : adjustedPoints(original.points, [dx, dy], handle, { kind: original.kind, width, height });
  if (original.measurement && points !== original.points) {
    const { unit, precision } = original.measurement;
    const measurement = measureDistance(points, calibrationFor(original), unit, precision);
    editingMark.preview = measurement ? { ...original, points, measurement } : original;
  } else editingMark.preview = { ...original, points };
  marksLayer.style.cursor = handle ? "move" : "grabbing";
}
function commitMarks(marks, target, fields = {}) {
  try {
    finishField();
    const before = snapshotReview(review);
    const finding = appendMarks(review, pageNo, marks, target, { ...fields, ...creationBy(reviewer.name) });
    remember(before);
    changed();
    selectFinding(finding, review.marks.at(-marks.length));
    if (target === "new") {
      revealInCompact("findings");
      $("comment").focus();
    }
    refreshMarks();
    return true;
  } catch (error) {
    message(error.message);
    refreshMarks();
    return false;
  }
}
marksLayer.onpointerdown = (e) => {
  if (!ready || e.button !== 0 || !e.isPrimary || pointerId !== undefined) return;
  const point = pagePoint(e);
  if ($("tool").value === "Selecionar") {
    beginMarkEdit(e, point);
    return;
  }
  const anchor = point.map(clamp);
  if (placement) {
    const marks = placeModel(placement, anchor, { width, height });
    if (!marks) {
      message("Mova a âncora para que todas as marcas caibam na folha.");
      return;
    }
    const { name, comment } = placement;
    if (commitMarks(marks, "new", { comment })) {
      setTool("Ler");
      message("Modelo “" + name + "” inserido em " + ref(selected) + ".");
    }
    return;
  }
  const tool = pickingCalibration ? { kind: measurementKind, style: defaultStyle(measurementKind) } : currentTool();
  if (!tool) {
    message("Informe cor, espessura e opacidade válidas.");
    return;
  }
  if (tool.kind === measurementKind && !pickingCalibration && !currentCalibration()) {
    message("Calibre a folha com uma cota conhecida antes de medir.");
    return;
  }
  const target = $("mark-target").value;
  drawingTarget =
    target === "free" ? null : target === "selected" ? selected : "new";
  drawing = {
    ...tool,
    findingId: pickingCalibration ? null : drawingTarget === "new" ? review.lastFindingId + 1 : drawingTarget,
    points: [anchor],
  };
  if (tool.kind === "Chamada") {
    drawing.points.push(...createCalloutBox(anchor, width, height, true));
    drawing.text = $("callout-text").value;
  }
  capturePointer(e);
  refreshMarks();
};
function move(e) {
  if (!ready || !e.isPrimary) return;
  if (placement) {
    placementPreview = placeModel(placement, pagePoint(e).map(clamp), { width, height });
  } else if (pointerId !== e.pointerId) {
    return;
  } else if (editingMark) {
    updateMarkEdit(e);
  } else if (drawing) {
    const end = pagePoint(e).map(clamp);
    if (drawing.kind === "Caneta") drawing.points.push(end);
    else if (drawing.kind === "Chamada") {
      const [anchor] = drawing.points;
      const besideTip = Math.hypot((anchor[0] - end[0]) * width, (anchor[1] - end[1]) * height) < 3;
      drawing.points.splice(1, 2, ...createCalloutBox(end, width, height, besideTip));
    }
    else if (drawing.kind !== "Nota") {
      drawing.points[1] = end;
      if (drawing.kind === measurementKind && !pickingCalibration) {
        drawing.measurement = measureDistance(drawing.points, currentCalibration(),
          $("measurement-unit").value, Number($("measurement-precision").value));
        showMeasurementPreview(drawing.measurement);
      }
    }
  } else return;
  refreshMarks();
}
marksLayer.onpointermove = move;
marksLayer.onpointerleave = () => {
  if (!placementPreview) return;
  placementPreview = null;
  refreshMarks();
};
marksLayer.onpointercancel = marksLayer.onlostpointercapture = (e) => {
  if (pointerId === e.pointerId) cancelPointer();
};
marksLayer.onpointerup = (e) => {
  if (pointerId !== e.pointerId) return;
  move(e);
  const edit = editingMark;
  const mark = drawing;
  endPointer();
  if (!edit) {
    if (pickingCalibration) openCalibration(mark.points);
    else if (mark.kind === measurementKind && !mark.measurement) {
      message("Arraste entre dois pontos distintos da folha para medir.");
      refreshMarks();
    } else if (commitMarks([mark], drawingTarget) && mark.measurement) {
      message(describeMeasurement(mark.measurement, calibrationFor(mark)) + ".");
    }
    return;
  }
  if (edit.preview.points !== edit.original.points) {
    remember();
    edit.original.points = edit.preview.points;
    if (edit.preview.measurement) edit.original.measurement = edit.preview.measurement;
    changed();
    list();
    message("Marca " + edit.original.id + " ajustada.");
  }
  refreshMarks();
};
function writeField(record, key, value) {
  if (!record || record[key] === value) return;
  remember();
  if (key === "text") record[key] = value;
  else recordIntervention(record, key, value, reviewer.name);
  changed();
  list();
  if (key === "text") refreshMarks();
  else refreshAttribution(record);
}

function finishField(cancel = false) {
  if (!editingField) return;
  const { record, key, element } = editingField;
  const hadPendingText = pendingText();
  editingField = null;
  if (cancel) {
    element.value = record[key];
    if (hadPendingText) {
      scheduleDraft();
      drafts.checkpoint();
    }
  } else writeField(record, key, element.value);
}

for (const [id, key] of [["comment", "comment"], ["selected-callout-text", "text"]]) {
  const element = $(id);
  element.onfocus = () => {
    const record = key === "text" ? selectedMark() : review.findings.find(({ id }) => id === selected);
    if (record) editingField = { record, key, element };
  };
  element.oninput = () => {
    if (editingField?.element === element) scheduleDraft();
  };
  element.onblur = () => {
    if (editingField?.element === element) finishField();
  };
}
$("reply").oninput = () => {
  if (selected === null) return;
  const draft = $("reply").value;
  if (draft) replyDrafts.set(selected, draft);
  else replyDrafts.delete(selected);
  $("send-reply").disabled = !draft.trim();
};
$("send-reply").onclick = () => {
  const finding = review.findings.find(({ id }) => id === selected);
  const text = $("reply").value;
  if (!finding || !text.trim()) return;
  finishField();
  remember();
  appendFindingReply(finding, text, reviewer.name);
  replyDrafts.delete(finding.id);
  $("reply").value = "";
  $("send-reply").disabled = true;
  refreshFindingConversation(finding);
  changed();
  list();
  message("Resposta adicionada a " + ref(finding.id) + ".");
  $("reply").focus();
};
for (const action of statusActions) {
  action.onclick = () => {
    const finding = review.findings.find(({ id }) => id === selected);
    const status = action.dataset.status;
    if (!finding || finding.status === status) return;
    const restoreFocus = document.activeElement === action;
    finishField();
    remember();
    changeFindingStatus(finding, status, reviewer.name);
    refreshFindingConversation(finding);
    changed();
    list();
    if (restoreFocus) $("status").focus();
    message(ref(finding.id) + " · " + status + ".");
  };
}
for (const id of ["finding-search", "finding-page"]) $(id).oninput = list;
for (const id of ["finding-author", "filter", "finding-sort"]) $(id).onchange = list;
$("clear-finding-filters").onclick = () => {
  resetFindingFilters();
  list();
  $("finding-search").focus();
};
$("delete").onclick = () => {
  if (selected === null) return;
  cancelPointer();
  finishField();
  remember();
  review.findings = review.findings.filter(
    (finding) => finding.id !== selected,
  );
  review.marks = review.marks.filter((mark) => mark.findingId !== selected);
  changed();
  selectFinding(null);
  refreshMarks();
};
function applyHistory(action) {
  cancelPointer();
  finishField();
  if (!history[action](review)) return;
  pickingCalibration = false;
  updateMeasurementControls();
  changed();
  selectFinding(null);
  refreshMarks();
  message(action === "undo" ? "Alteração desfeita." : "Alteração refeita.");
}
$("undo").onclick = () => applyHistory("undo");
$("redo").onclick = () => applyHistory("redo");
const stem = () => review.name.replace(/\.pdf$/i, "");
$("save").onclick = () =>
  run(async () => {
    const file = pack(bytes, review);
    if (!(await deliver(file, stem() + ".revisa", sourcePath))) {
      message("Gravação cancelada.");
      return;
    }
    history.markSaved();
    const cleared = await drafts.clear();
    let key;
    try {
      key = await draftKey(new Uint8Array(await file.arrayBuffer()), true, draftStore.fingerprint);
    } catch {
      draftStatus("Rascunho local indisponível para este arquivo.");
    }
    drafts.open(key);
    if (cleared && key) draftStatus("");
    $("name").textContent = review.name;
    message("Revisão salva com o PDF original e os apontamentos.");
  });
function exportPdf(format) {
  return run(async () => {
    const selection = await chooseExport(review, doc.numPages, format);
    if (!selection) {
      message("Exportação cancelada.");
      return;
    }
    const commented = format === "annotated";
    const filtered = selection.mode === "filtered";
    message(commented ? "Preparando PDF com marcações e relatório…" : "Preparando relatório avulso…");
    const options = { pages: filtered ? selection.pages : undefined, includeFree: selection.includeFree };
    const file = commented
      ? await annotated(bytes, doc, selection.review, options)
      : await report(doc, selection.review, options);
    const name = stem() + (commented ? "-comentado" : "-relatorio") + (filtered ? "-filtrado" : "") + ".pdf";
    if (await deliver(file, name, sourcePath, bytes))
      message(commented ? "PDF comentado exportado." : "Relatório avulso exportado.");
    else message("Exportação cancelada.");
  });
}
$("export").onclick = () => exportPdf("annotated");
$("export-report").onclick = () => exportPdf("report");
window.addEventListener("beforeunload", (e) => {
  if (history.dirty || pendingText() || customFields.pendingValue() || hasUnsentReply()) {
    e.preventDefault();
    e.returnValue = "";
  }
});
let comparison, pairs, comparisonLabels, requestedComparisonPage;
let comparisonIdentity, evidenceVisit = 0;
let comparisonView, comparisonReady = false, comparisonAnchor, comparisonZoomFrame;
let linkedPose, linkedResizeTimer;
const otherScroll = $("other-scroll");
const incomingView = { base: null, compared: null };
const linkedScroll = { base: null, compared: null };
const verification = connectComparisonEvidence({
  panel: $("comparison-evidence"),
  paper: $("other-paper"),
  overlay: $("comparison-highlight"),
  beforePick() {
    revealInCompact("comparison", otherScroll);
    if (layout.compact) message("Arraste sobre o detalhe. Depois volte a Apontamentos para registrar a decisão.");
  },
  onDecision(status, reason, evidence) {
    const finding = review?.findings.find(({ id }) => id === selected);
    if (!finding || !comparisonReady || evidence.page !== requestedComparisonPage ||
        evidence.sha256 !== comparisonIdentity?.sha256) return false;
    finishField();
    const before = snapshotReview(review);
    if (!changeFindingStatus(finding, status, reviewer.name, { reason, evidence })) return false;
    remember(before);
    refreshFindingConversation(finding);
    changed();
    list();
    message(ref(finding.id) + " · " + status + " com evidência.");
    return true;
  },
});

function updateVerification(finding = review?.findings.find(({ id }) => id === selected)) {
  verification.update({
    finding, comparing: Boolean(comparison), identity: comparisonIdentity,
    page: requestedComparisonPage, ready: comparisonReady,
  });
}

async function openComparisonEvidence(finding, evidence) {
  const visit = ++evidenceVisit;
  const source = comparison;
  if (!source) {
    message("Abra o PDF comparado " + evidence.name + " para ver esta evidência.");
    return;
  }
  if (comparisonIdentity?.sha256 !== evidence.sha256 || evidence.page > source.numPages) {
    message("O PDF comparado aberto não corresponde à evidência. Abra " + evidence.name + ".");
    return;
  }
  setComparisonMode("independent");
  navigateToFinding(finding);
  await drawComparison(evidence.page, { force: !comparisonReady });
  if (visit !== evidenceVisit || source !== comparison || selected !== finding.id ||
      requestedComparisonPage !== evidence.page || !comparisonReady) return;
  verification.show(evidence.region);
  revealInCompact("comparison", otherScroll);
  if (evidence.region) {
    const [x, y, right, bottom] = evidence.region;
    centerView("compared", { x: (x + right) / 2, y: (y + bottom) / 2 });
  }
  message("Evidência localizada em " + evidence.name + " · p. " + evidence.page + ".");
}

function setCustomZoom(selectId, optionId, scale) {
  scale = clampZoom(scale);
  const option = $(optionId);
  option.value = String(scale);
  option.textContent = Math.round(scale * 100) + "%";
  option.hidden = false;
  $(selectId).value = option.value;
  return scale;
}

function linkEnabled() {
  return Boolean(comparison && comparisonPaired() && $("comparison-link").checked &&
    pairs.get(pageNo) !== null && pairs.get(pageNo) === requestedComparisonPage);
}

function pane(side) {
  return side === "base"
    ? { area: viewerScroll, paper: $("paper"), page: displayedPage, scale: appliedZoom, ready }
    : { area: otherScroll, paper: $("other-paper"), page: comparisonView?.page,
        scale: comparisonView?.scale, ready: comparisonReady };
}

function viewportCenter(view) {
  const bounds = view.area.getBoundingClientRect();
  return { left: bounds.left, top: bounds.top, width: view.area.clientWidth, height: view.area.clientHeight };
}

function viewportCenterAnchor(side) {
  const view = pane(side);
  if (!view.ready) return null;
  const area = viewportCenter(view);
  return {
    ...linkedViewportPose(area, view.paper.getBoundingClientRect()),
    clientX: area.left + area.width / 2,
    clientY: area.top + area.height / 2,
  };
}

function scrollView(side, anchor) {
  const { area, paper } = pane(side);
  const original = { left: area.scrollLeft, top: area.scrollTop };
  area.scrollTo(anchoredScroll(anchor, paper.getBoundingClientRect(), original));
  if (area.scrollLeft !== original.left || area.scrollTop !== original.top)
    linkedScroll[side] = { left: area.scrollLeft, top: area.scrollTop };
}

function centerView(side, pose) {
  const area = viewportCenter(pane(side));
  scrollView(side, {
    ...pose,
    clientX: area.left + area.width / 2,
    clientY: area.top + area.height / 2,
  });
}

function applyLinkedPose(side, pose) {
  const view = pane(side);
  if (!view.ready) {
    if (incomingView[side]) incomingView[side].pose = pose;
    return;
  }
  const pageWidth = view.paper.getBoundingClientRect().width / view.scale;
  const scale = linkedViewportScale(pose, view.area.clientWidth, pageWidth);
  if (Math.abs(scale - view.scale) * pageWidth <= 1) {
    centerView(side, pose);
    return;
  }
  incomingView[side] = { page: view.page, pose };
  if (side === "base") {
    pendingZoom = null;
    setCustomZoom("zoom", "custom-zoom", scale);
    show(pageNo);
  } else {
    comparisonAnchor = null;
    setCustomZoom("other-zoom", "other-custom-zoom", scale);
    drawComparison(requestedComparisonPage, { force: true });
  }
}

function syncViewportFrom(side) {
  if (!linkEnabled()) return;
  const view = pane(side);
  if (!view.ready) return;
  linkedPose = linkedViewportPose(viewportCenter(view), view.paper.getBoundingClientRect());
  applyLinkedPose(side === "base" ? "compared" : "base", linkedPose);
}

function finishLinkedView(side, source) {
  const incoming = incomingView[side];
  incomingView[side] = null;
  if (!linkEnabled()) return;
  if (incoming && incoming.page === pane(side).page) applyLinkedPose(side, incoming.pose);
  else syncViewportFrom(source);
}

function scheduleLinkedResize() {
  clearTimeout(linkedResizeTimer);
  linkedResizeTimer = setTimeout(() => {
    if (!linkEnabled() || !linkedPose) return;
    applyLinkedPose("base", linkedPose);
    applyLinkedPose("compared", linkedPose);
  }, 120);
}

for (const side of ["base", "compared"]) {
  const area = pane(side).area;
  area.addEventListener("scroll", () => {
    const ignored = linkedScroll[side];
    linkedScroll[side] = null;
    if (!ignored || ignored.left !== area.scrollLeft || ignored.top !== area.scrollTop)
      syncViewportFrom(side);
  }, { passive: true });
}

connectViewport({
  area: otherScroll,
  paper: $("other-paper"),
  tool: () => verification.picking ? "Selecionar" : "Mão",
  canPanTouch: () => !verification.picking,
  hasDocument: () => Boolean(comparison && comparisonView && !busy),
  currentZoom: () => comparisonAnchor?.scale ?? comparisonView?.scale ?? 1,
  cancelDrawing() { verification.cancel(); },
  zoom(scale, anchor) {
    if (comparisonView?.page !== requestedComparisonPage) return;
    incomingView.compared = null;
    scale = setCustomZoom("other-zoom", "other-custom-zoom", scale);
    comparisonAnchor = { page: requestedComparisonPage, scale, anchor };
    if (!comparisonZoomFrame) comparisonZoomFrame = requestAnimationFrame(() => {
      comparisonZoomFrame = 0;
      if (comparisonAnchor?.page === requestedComparisonPage)
        drawComparison(requestedComparisonPage, { force: true, viewSource: "compared" });
    });
  },
});

let previousComparisonWidth, previousComparisonHeight;
new ResizeObserver(() => {
  const { clientWidth, clientHeight } = otherScroll;
  const widthChanged = clientWidth !== previousComparisonWidth;
  const heightChanged = clientHeight !== previousComparisonHeight;
  previousComparisonWidth = clientWidth;
  previousComparisonHeight = clientHeight;
  if (!comparisonReady || !(widthChanged || heightChanged)) return;
  if (linkEnabled()) scheduleLinkedResize();
  else if (($("other-zoom").value === "fit" && widthChanged) || $("other-zoom").value === "whole")
    drawComparison(requestedComparisonPage, { force: true });
}).observe(otherScroll);

function pageDescription(page, labels) {
  const label = pageLabel(labels, page);
  return "p. " + page + (label ? " (" + label + ")" : "");
}

function comparisonPaired() {
  return $("comparison-mode").value === "paired";
}

function updateComparisonControls() {
  if (!comparison) return;
  $("pair-base-page").textContent = pageDescription(pageNo, pageLabels);
  $("pair-other").value = pairs.get(pageNo) ?? "";
  $("pair-clear").disabled = pairs.get(pageNo) === null;
  $("otherPage").disabled = comparisonPaired();
  $("comparison-link").disabled = !comparisonPaired();
  $("other-zoom").disabled = requestedComparisonPage === null;
  const label = requestedComparisonPage && pageLabel(comparisonLabels, requestedComparisonPage);
  $("other-page-label").textContent = label ? "Rótulo " + label : "";
  $("other-page-label").hidden = !label;
  updateVerification();
}

function refreshPairs() {
  if (!comparison) return;
  updateComparisonControls();
  const fragment = document.createDocumentFragment();
  for (const [base, compared] of pairs.rows()) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = [
      base ? "Origem " + pageDescription(base, pageLabels) : "Sem página na origem",
      compared ? "Comparada " + pageDescription(compared, comparisonLabels) : "Sem página na revisão comparada",
    ].join(" · ");
    button.onclick = () => {
      if (base !== null) show(base);
      else {
        setComparisonMode("independent");
      }
      drawComparison(compared);
    };
    row.append(button);
    fragment.append(row);
  }
  $("pair-list").replaceChildren(fragment);
}

function syncComparisonPage() {
  if (!comparison) return;
  updateComparisonControls();
  if (comparisonPaired()) drawComparison(pairs.get(pageNo));
}

function setComparisonPair(compared) {
  if (!pairs?.set(pageNo, compared)) return;
  refreshPairs();
  syncComparisonPage();
}

async function drawComparison(n, { force = false, viewSource = "base" } = {}) {
  const source = comparison;
  if (!source || (!force && n === requestedComparisonPage)) return;
  const job = comparisonRender.start();
  comparisonReady = false;
  if (incomingView.compared?.page !== n) incomingView.compared = null;
  if (comparisonAnchor?.page !== n) comparisonAnchor = null;
  requestedComparisonPage = n;
  $("otherPage").value = n ?? "";
  const status = $("comparison-message");
  status.textContent = n === null ? "Página sem correspondência." : "";
  status.hidden = n !== null;
  otherScroll.hidden = n === null;
  updateComparisonControls();
  if (n === null) {
    comparisonFeedback.clear();
    releaseCanvas($("otherCanvas"));
    return;
  }
  const feedback = comparisonFeedback.start("Renderizando página comparada " + n + "…");
  let canvas;
  try {
    const page = await source.getPage(n);
    if (!job.active) return;
    const base = page.getViewport({ scale: 1 });
    const scale = viewScale($("other-zoom").value, base, {
      width: otherScroll.clientWidth,
      height: otherScroll.clientHeight,
    });
    const anchor = comparisonAnchor;
    const css = page.getViewport({ scale });
    const px = rasterScale(css.width, css.height, devicePixelRatio || 1);
    const viewport = page.getViewport({ scale: scale * px });
    canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await job.wait(page.render({ canvasContext: canvas.getContext("2d"), viewport }));
    if (!job.active) return;
    const old = $("otherCanvas");
    canvas.id = "otherCanvas";
    old.replaceWith(canvas);
    releaseCanvas(old);
    const paper = $("other-paper");
    for (const element of [paper, canvas]) {
      element.style.width = css.width + "px";
      element.style.height = css.height + "px";
    }
    comparisonView = { page: n, scale };
    comparisonReady = true;
    updateVerification();
    if (anchor && anchor === comparisonAnchor) {
      scrollView("compared", anchor.anchor);
      comparisonAnchor = null;
    }
    finishLinkedView("compared", viewSource);
  } catch (error) {
    if (job.active) {
      requestedComparisonPage = undefined;
      updateVerification();
      message("Falha ao exibir a comparação: " + error.message);
    }
  } finally {
    comparisonFeedback.finish(feedback);
    if (canvas && !canvas.isConnected) releaseCanvas(canvas);
  }
}
async function closeComparison() {
  const old = comparison;
  comparison = pairs = comparisonLabels = comparisonIdentity = null;
  evidenceVisit++;
  requestedComparisonPage = undefined;
  comparisonReady = false;
  updateVerification();
  comparisonView = comparisonAnchor = linkedPose = null;
  incomingView.base = incomingView.compared = null;
  linkedScroll.base = linkedScroll.compared = null;
  $("comparison-link").checked = false;
  $("pair-list").replaceChildren();
  comparisonRender.cancel();
  comparisonFeedback.clear();
  releaseCanvas($("otherCanvas"));
  $("comparison").hidden = true;
  layout.setComparison(false);
  document.querySelector(".split").classList.remove("comparing");
  await old?.destroy();
}
async function compare(input) {
  if (!input) return;
  const identification = identifyComparedPdf(input.bytes).catch(() => null);
  const next = await pdfjs.getDocument({
    data: input.bytes,
    isEvalSupported: false,
    standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
    cMapUrl: "/vendor/pdfjs/cmaps/",
    cMapPacked: true,
    wasmUrl: "/vendor/pdfjs/wasm/",
  }).promise;
  const sha256 = await identification;
  await closeComparison();
  comparison = next;
  comparisonIdentity = sha256 ? { name: input.name, sha256 } : null;
  pairs = createPagePairs(doc.numPages, next.numPages);
  $("otherName").textContent = input.name;
  $("pair-base-name").textContent = review.name;
  $("pair-other").max = $("otherPage").max = next.numPages;
  $("comparison-mode").value = "independent";
  $("other-zoom").value = "fit";
  otherScroll.scrollTo(0, 0);
  $("pairing").open = false;
  $("comparison").hidden = false;
  layout.setComparison(true);
  if (layout.compact) {
    layout.select("comparison");
    operationFocus = otherScroll;
  }
  document.querySelector(".split").classList.add("comparing");
  refreshPairs();
  next.getPageLabels().then((labels) => {
    if (comparison !== next) return;
    comparisonLabels = labels;
    refreshPairs();
  }).catch(() => {});
  drawComparison(Math.min(next.numPages, pageNo));
}
$("compare").onclick = () =>
  run(async () => compare(await choose($("otherFile"))));
$("otherFile").onchange = () =>
  run(async () => {
    const f = $("otherFile").files[0];
    $("otherFile").value = "";
    if (f)
      await compare({
        name: f.name,
        bytes: new Uint8Array(await f.arrayBuffer()),
      });
  });
$("otherPage").onchange = () => {
  if (!comparison || comparisonPaired()) return;
  const number = Math.round($("otherPage").valueAsNumber) || 1;
  const page = Math.max(1, Math.min(comparison.numPages, number));
  $("otherPage").value = page;
  drawComparison(page);
};
function setComparisonMode(mode) {
  $("comparison-mode").value = mode;
  if (!comparisonPaired()) {
    $("comparison-link").checked = false;
    incomingView.base = incomingView.compared = linkedPose = null;
  }
  syncComparisonPage();
  if (!comparisonPaired() && requestedComparisonPage === null) drawComparison(1);
}
$("comparison-mode").onchange = (event) => setComparisonMode(event.target.value);
$("comparison-link").onchange = () => {
  if (linkEnabled()) syncViewportFrom("base");
  else incomingView.base = incomingView.compared = linkedPose = null;
};
$("other-zoom").onchange = () => {
  if (!requestedComparisonPage) return;
  incomingView.compared = null;
  const anchor = viewportCenterAnchor("compared");
  comparisonAnchor = anchor ? { page: requestedComparisonPage, anchor } : null;
  drawComparison(requestedComparisonPage, { force: true, viewSource: "compared" });
};
$("pair-save").onclick = () => {
  const field = $("pair-other");
  if (field.reportValidity() && field.value) setComparisonPair(field.valueAsNumber);
};
$("pair-clear").onclick = () => setComparisonPair(null);
$("closeCompare").onclick = () => run(async () => {
  await closeComparison();
  operationFocus = layout.compact ? $("show-document") : $("compare");
});
let renderedText, searchTask, searchIndex = -1, revealResult;
let searchResults = [];

function searchStatus(text) {
  $("find-status").textContent = text;
  $("find-prev").disabled = $("find-next").disabled = !searchResults.length;
}

function clearSearch(status) {
  searchTask?.abort();
  searchTask = null;
  searchResults = [];
  searchIndex = -1;
  revealResult = null;
  $("find-overlay").replaceChildren();
  searchStatus(status);
}

function paintSearch() {
  const overlay = $("find-overlay");
  overlay.replaceChildren();
  const result = searchResults[searchIndex];
  if (!result || result.page !== pageNo || renderedText?.page !== pageNo) return;
  const paper = $("paper").getBoundingClientRect();
  let first;
  for (const { item, start, end } of result.segments) {
    const text = renderedText.divs[item]?.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE || end > text.length) continue;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    for (const box of range.getClientRects()) {
      if (!box.width || !box.height) continue;
      first ??= box;
      const highlight = document.createElement("span");
      Object.assign(highlight.style, {
        left: box.left - paper.left + "px",
        top: box.top - paper.top + "px",
        width: box.width + "px",
        height: box.height + "px",
      });
      overlay.append(highlight);
    }
  }
  if (revealResult !== result) return;
  revealResult = null;
  if (!first) return;
  const area = viewerScroll.getBoundingClientRect();
  viewerScroll.scrollTo({
    left: viewerScroll.scrollLeft + (first.left + first.right - area.left - area.right) / 2,
    top: viewerScroll.scrollTop + (first.top + first.bottom - area.top - area.bottom) / 2,
  });
}

function jumpToResult(index) {
  if (!searchResults.length) return;
  searchIndex = (index + searchResults.length) % searchResults.length;
  const result = searchResults[searchIndex];
  revealResult = result;
  searchStatus((searchIndex + 1) + " de " + searchResults.length + " · página " + result.page);
  if (result.page === pageNo && renderedText?.page === pageNo) paintSearch();
  else if (result.page !== pageNo || ready) show(result.page);
}

$("find").onclick = async () => {
  if (!doc) return;
  const term = queryTerm($("query").value);
  clearSearch(term ? "Buscando no PDF…" : "Digite o texto a localizar.");
  if (!term) return;
  const task = new AbortController();
  searchTask = task;
  try {
    const { results, hasText } = await searchDocument(doc, term, task.signal);
    if (searchTask !== task) return;
    searchResults = results;
    if (results.length) jumpToResult(0);
    else searchStatus(hasText ? "Nenhuma ocorrência." : "Este PDF não tem texto pesquisável.");
  } catch (error) {
    if (searchTask === task) searchStatus("Falha na busca: " + error.message);
  } finally {
    if (searchTask === task) searchTask = null;
  }
};
$("query").oninput = () => clearSearch($("query").value.trim() ? "Pressione Enter para buscar." : "Digite o texto a localizar.");
$("query").onkeydown = (event) => {
  if (event.key === "Enter") $("find").click();
};
$("find-prev").onclick = () => jumpToResult(searchIndex - 1);
$("find-next").onclick = () => jumpToResult(searchIndex + 1);

const fileHelp = $("file-help-dialog");
$("file-help").onclick = () => {
  if (!busy) fileHelp.showModal();
};
fileHelp.onclose = () => $("file-help").focus({ preventScroll: true });
for (const button of fileHelp.querySelectorAll("[data-example]")) {
  button.onclick = () => {
    fileHelp.close();
    run(async () => {
      const name = button.dataset.example;
      const response = await fetch("/exemplos/" + name);
      if (!response.ok) throw Error("Não foi possível carregar o PDF de exemplo.");
      message(await deliver(await response.blob(), name, sourcePath, bytes)
        ? "PDF de exemplo salvo."
        : "Download do exemplo cancelado.");
    });
  };
}
