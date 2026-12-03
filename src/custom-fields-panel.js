import {
  changeFieldValue, customFieldTextLimit, customFieldTypes, moveCustomField, removeCustomField, saveCustomField,
} from "./custom-fields.js";

const exampleFields = [
  { label: "Disciplina", type: "choice", options: ["Estruturas", "Arquitetura", "Instalações"] },
  { label: "Prioridade", type: "choice", options: ["Alta", "Média", "Baixa"] },
  { label: "Responsável", type: "text" },
  { label: "Prazo", type: "date" },
];
const noFields = [];
const orderValue = ({ id }) => "campo-" + id;
const displayValue = (field, value) =>
  value && field.type === "date" ? value.split("-").reverse().join("/") : value;

function uiButton(text, handler, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  if (label) button.setAttribute("aria-label", label);
  button.onclick = handler;
  return button;
}

function fieldControl(field, title, blank, value) {
  const label = document.createElement("label");
  label.textContent = title;
  const input = document.createElement(field.type === "choice" ? "select" : "input");
  if (field.type === "choice") {
    input.append(new Option(blank, ""), ...field.options.map((option) => new Option(option)));
  } else {
    input.type = field.type;
    if (field.type === "text") input.maxLength = customFieldTextLimit;
    if (field.type === "date") input.max = "9999-12-31";
  }
  input.value = value;
  label.append(input);
  return { label, input };
}

export function connectCustomFields({ readReview, commitDefinitions, commitValue, draftChanged, filterChanged, message }) {
  const $ = (id) => document.getElementById(id);
  const fields = () => readReview().customFields ?? noFields;
  const visibleFields = () => fields().filter(({ visible }) => visible);
  const dialog = $("custom-fields-dialog");
  const form = $("custom-field-form");
  const nameInput = $("custom-field-label");
  const typeInput = $("custom-field-type");
  const optionsInput = $("custom-field-options");
  const sort = $("finding-sort");
  const filterControls = $("custom-field-filter-controls");
  let editingId, renderedFields;
  let filterInputs = new Map();
  const editorInputs = new WeakMap();

  function syncFilters() {
    const definitions = fields();
    if (renderedFields === definitions) return;
    renderedFields = definitions;
    const previousInputs = filterInputs;
    filterInputs = new Map();
    filterControls.replaceChildren(...definitions.map((field) => {
      const value = previousInputs.get(field.id)?.value ?? "";
      const { label, input } = fieldControl(field, "Filtrar por " + field.label, "Todas as opções", value);
      if (field.type === "text") input.placeholder = "Contém texto";
      input.oninput = filterChanged;
      filterInputs.set(field.id, input);
      return label;
    }));
    $("custom-field-filters").hidden = !definitions.length;
    const shown = visibleFields();
    const sortGroup = $("custom-field-sort");
    const previousSort = sort.value;
    sortGroup.replaceChildren(...shown.map((field) => new Option(field.label, orderValue(field))));
    sortGroup.hidden = !shown.length;
    sort.value = [...sort.options].some(({ value }) => value === previousSort) ? previousSort : "id";
    $("workspace-panes").classList.toggle("has-triage-columns", Boolean(shown.length));
  }

  function filters() {
    syncFilters();
    const customFilters = [];
    for (const field of fields()) {
      const value = filterInputs.get(field.id).value.trim();
      if (value) customFilters.push({ field, value });
    }
    $("custom-field-filter-summary").textContent = "Filtrar pelos campos" +
      (customFilters.length ? " (" + customFilters.length + ")" : "");
    const customSort = visibleFields().find((field) => orderValue(field) === sort.value) ?? null;
    return { customFilters, customSort };
  }

  function resetFilters(reload) {
    if (reload) {
      renderedFields = null;
      filterInputs.clear();
      $("custom-field-filters").open = false;
      if (sort.value.startsWith("campo-")) sort.value = "id";
    } else {
      for (const input of filterInputs.values()) input.value = "";
    }
  }

  function renderEditor(finding) {
    const definitions = fields();
    $("custom-field-editor").hidden = !finding || !definitions.length;
    $("custom-field-values").replaceChildren(...(finding ? definitions : noFields).map((field) => {
      const { label, input } = fieldControl(field, field.label, "Sem valor", finding.fieldValues?.[field.id] ?? "");
      editorInputs.set(input, { field, finding });
      input.oninput = draftChanged;
      input.onchange = () => {
        if (!input.reportValidity()) return;
        try {
          const change = changeFieldValue(finding, field, input.value);
          if (change) commitValue(finding, change);
          input.value = finding.fieldValues?.[field.id] ?? "";
        } catch (error) {
          input.value = finding.fieldValues?.[field.id] ?? "";
          message(error.message);
        }
      };
      return label;
    }));
  }

  function pendingValue() {
    const input = document.activeElement;
    const target = editorInputs.get(input);
    if (!target || !input.validity.valid) return null;
    const { finding, field } = target;
    if (!readReview()?.findings.includes(finding) || !fields().includes(field)) return null;
    try {
      const change = changeFieldValue(finding, field, input.value);
      return change ? { finding, field, input, change } : null;
    } catch {
      return null;
    }
  }

  function withDraftValue(snapshot) {
    const edit = pendingValue();
    if (!edit) return snapshot;
    return { ...snapshot, findings: snapshot.findings.map((finding) => finding.id === edit.finding.id
      ? { ...finding, ...edit.change } : finding) };
  }

  function finishValue() {
    const edit = pendingValue();
    if (!edit) return;
    commitValue(edit.finding, edit.change);
    edit.input.value = edit.finding.fieldValues?.[edit.field.id] ?? "";
  }

  function openEditor(field) {
    editingId = field?.id;
    $("custom-field-form-title").textContent = field ? "Editar campo" : "Novo campo";
    nameInput.value = field?.label ?? "";
    typeInput.value = field?.type ?? "text";
    typeInput.disabled = Boolean(field);
    optionsInput.value = field?.options?.join("\n") ?? "";
    $("custom-field-error").hidden = true;
    form.hidden = false;
    typeInput.onchange();
    nameInput.focus();
  }

  function renderSettings() {
    const definitions = fields();
    $("example-custom-fields").disabled = Boolean(definitions.length);
    $("custom-field-definitions").replaceChildren(...definitions.map((field, index) => {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = field.label;
      const type = document.createElement("small");
      type.textContent = customFieldTypes[field.type];
      const visibility = document.createElement("label");
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.checked = field.visible;
      toggle.dataset.action = "mostrar-" + field.id;
      toggle.setAttribute("aria-label", "Mostrar coluna " + field.label);
      toggle.onchange = () => applyDefinitions(
        saveCustomField(readReview(), { ...field, visible: toggle.checked }), toggle.dataset.action,
      );
      visibility.append(toggle, "Mostrar coluna");

      const up = uiButton("↑", () => applyDefinitions(
        moveCustomField(readReview(), field.id, -1), "subir-" + field.id,
      ), "Subir campo " + field.label);
      const down = uiButton("↓", () => applyDefinitions(
        moveCustomField(readReview(), field.id, 1), "descer-" + field.id,
      ), "Descer campo " + field.label);
      up.disabled = index === 0;
      down.disabled = index === definitions.length - 1;
      up.dataset.action = "subir-" + field.id;
      down.dataset.action = "descer-" + field.id;
      const edit = uiButton("Editar", () => openEditor(field), "Editar campo " + field.label);
      edit.dataset.action = "editar-" + field.id;
      const remove = uiButton("Excluir", () => {
        const review = readReview();
        const uses = review.findings.filter(({ fieldValues }) => fieldValues?.[field.id]).length;
        if (uses && !confirm("Excluir o campo “" + field.label + "”? " +
          "Os valores preenchidos em " + uses + (uses === 1 ? " apontamento serão removidos." : " apontamentos serão removidos.")))
          return;
        if (editingId === field.id) form.hidden = true;
        applyDefinitions(removeCustomField(review, field.id));
      }, "Excluir campo " + field.label);
      const actions = document.createElement("div");
      actions.className = "finding-mark-actions";
      actions.append(up, down, edit, remove);
      row.append(name, type, visibility, actions);
      return row;
    }));
  }

  function applyDefinitions(change, action) {
    if (!change) return;
    commitDefinitions(change);
    renderSettings();
    const rowAction = action ? dialog.querySelector('[data-action="' + action + '"]') : null;
    const id = action?.split("-").at(-1);
    const fallback = id ? dialog.querySelector('[data-action="editar-' + id + '"]') : null;
    (rowAction && !rowAction.disabled ? rowAction : fallback ?? $("new-custom-field")).focus();
  }

  function renderFindings(container, findings, findingButton) {
    if (!findings.length) return;
    const shown = visibleFields();
    if (!shown.length) {
      for (const finding of findings) container.append(findingButton(finding));
      return;
    }

    const scroll = document.createElement("div");
    scroll.className = "custom-column-scroll";
    const table = document.createElement("table");
    table.setAttribute("aria-label", "Apontamentos e campos");
    const header = table.createTHead().insertRow();
    for (const label of ["Apontamento", ...shown.map((field) => field.label)]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = label;
      header.append(cell);
    }
    const body = table.createTBody();
    for (const finding of findings) {
      const row = body.insertRow();
      row.insertCell().append(findingButton(finding));
      for (const field of shown) {
        row.insertCell().textContent = displayValue(field, finding.fieldValues?.[field.id]) || "—";
      }
    }
    scroll.append(table);
    container.append(scroll);
  }

  typeInput.onchange = () => {
    const choice = typeInput.value === "choice";
    $("custom-field-options-label").hidden = !choice;
    optionsInput.required = choice;
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const previous = fields().find(({ id }) => id === editingId);
    try {
      const change = saveCustomField(readReview(), {
        id: editingId,
        label: nameInput.value,
        type: typeInput.value,
        options: optionsInput.value.split("\n"),
        visible: previous?.visible,
      });
      form.hidden = true;
      if (change) applyDefinitions(change, "editar-" + (editingId ?? change.lastCustomFieldId));
      else $("new-custom-field").focus();
    } catch (error) {
      const alert = $("custom-field-error");
      alert.textContent = error.message;
      alert.hidden = false;
    }
  };
  $("configure-custom-fields").onclick = () => {
    form.hidden = true;
    renderSettings();
    dialog.showModal();
    $("new-custom-field").focus();
  };
  $("close-custom-fields").onclick = () => dialog.close();
  dialog.onclose = () => $("configure-custom-fields").focus();
  $("cancel-custom-field").onclick = () => {
    form.hidden = true;
    $("new-custom-field").focus();
  };
  $("new-custom-field").onclick = () => openEditor();
  $("example-custom-fields").onclick = () => {
    const next = { ...readReview() };
    for (const field of exampleFields) Object.assign(next, saveCustomField(next, field));
    form.hidden = true;
    const { customFields, lastCustomFieldId } = next;
    applyDefinitions({ customFields, lastCustomFieldId });
  };

  return { filters, renderEditor, renderFindings, resetFilters, pendingValue, withDraftValue, finishValue };
}
