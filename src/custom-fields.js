export const customFieldTypes = { text: "Texto", choice: "Seleção de opções", date: "Data" };
export const customFieldLabelLimit = 80;
export const customFieldTextLimit = 500;
const sortLabels = new Intl.Collator("pt-BR");
const folded = (value) => value.normalize("NFKD").replace(/\p{M}+/gu, "").toLocaleLowerCase("pt-BR");
const validLabel = (value) => typeof value === "string" &&
  value.length > 0 && value.length <= customFieldLabelLimit && value.trim() === value;
const uniqueLabels = (values) => new Set(values.map(folded)).size === values.length;
const plainRecord = (value) => Boolean(value) && Object.getPrototypeOf(value) === Object.prototype;

function validDate(value) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return year > 0 && year === date.getUTCFullYear() &&
    month === date.getUTCMonth() + 1 && day === date.getUTCDate();
}

function validValue(field, value) {
  if (typeof value !== "string" || !value || value.trim() !== value) return false;
  if (field.type === "choice") return field.options.includes(value);
  if (field.type === "date") return validDate(value);
  return value.length <= customFieldTextLimit;
}

export function customFieldDefinitions(fields, counter) {
  if (fields === undefined && counter === undefined) return new Map();
  const definitions = new Map();
  if (!Number.isSafeInteger(counter) || counter < 0 || (fields !== undefined && !Array.isArray(fields)))
    throw Error("Configuração de campos personalizados inválida.");
  for (const field of fields ?? []) {
    if (!plainRecord(field) || !Number.isSafeInteger(field.id) || field.id < 1 ||
        field.id > counter || definitions.has(field.id) || !validLabel(field.label) ||
        !Object.hasOwn(customFieldTypes, field.type) || typeof field.visible !== "boolean" ||
        (field.type === "choice"
          ? !Array.isArray(field.options) || !field.options.length || !field.options.every(validLabel) ||
            !uniqueLabels(field.options)
          : field.options !== undefined))
      throw Error("Configuração de campos personalizados inválida.");
    definitions.set(field.id, field);
  }
  if (!uniqueLabels([...definitions.values()].map(({ label }) => label)))
    throw Error("Os nomes dos campos personalizados precisam ser distintos.");
  return definitions;
}

export function validCustomFieldValues(values, definitions) {
  if (values === undefined) return true;
  if (!plainRecord(values)) return false;
  return Object.entries(values).every(([key, value]) => {
    const field = definitions.get(Number(key));
    return field && String(field.id) === key && validValue(field, value);
  });
}

export function saveCustomField(review, { id, label, type, options, visible = true }) {
  const fields = review.customFields ?? [];
  const previous = fields.find((field) => field.id === id);
  if (id !== undefined && (!previous || previous.type !== type))
    throw Error("Escolha um campo existente com o mesmo tipo.");
  const nextLabel = typeof label === "string" ? label.trim() : "";
  if (!validLabel(nextLabel)) throw Error("Informe um nome de até 80 caracteres.");
  if (fields.some((field) => field !== previous && folded(field.label) === folded(nextLabel)))
    throw Error("Escolha um nome que ainda não foi usado.");
  const lastCustomFieldId = (review.lastCustomFieldId ?? 0) + (previous ? 0 : 1);
  if (!Number.isSafeInteger(lastCustomFieldId))
    throw Error("A revisão atingiu o limite de numeração de campos.");
  const field = { id: previous?.id ?? lastCustomFieldId, label: nextLabel, type, visible };
  if (type === "choice") {
    if (!Array.isArray(options) || !options.every((option) => typeof option === "string"))
      throw Error("Informe as opções do campo.");
    field.options = options.map((option) => option.trim()).filter(Boolean);
    if (!field.options.length || !field.options.every(validLabel) || !uniqueLabels(field.options))
      throw Error("Informe opções distintas, com até 80 caracteres cada.");
    if (previous && review.findings.some((finding) => {
      const value = finding.fieldValues?.[field.id];
      return value && !field.options.includes(value);
    })) throw Error("Há uma opção em uso. Altere seu valor nos apontamentos antes de retirá-la.");
  }
  if (previous && field.label === previous.label && field.visible === previous.visible &&
      field.options?.length === previous.options?.length &&
      (!field.options || field.options.every((option, index) => option === previous.options[index])))
    return null;
  const customFields = previous ? fields.map((item) => item === previous ? field : item) : [...fields, field];
  customFieldDefinitions(customFields, lastCustomFieldId);
  return { customFields, lastCustomFieldId };
}

export function moveCustomField(review, id, shift) {
  if (!Number.isSafeInteger(shift)) return null;
  const fields = review.customFields ?? [];
  const from = fields.findIndex((field) => field.id === id);
  const to = from + shift;
  if (from < 0 || to < 0 || to >= fields.length || from === to) return null;
  const customFields = [...fields];
  const [field] = customFields.splice(from, 1);
  customFields.splice(to, 0, field);
  return { customFields };
}

export function removeCustomField(review, id) {
  const fields = review.customFields ?? [];
  const customFields = fields.filter((field) => field.id !== id);
  if (customFields.length === fields.length) return null;
  const findings = review.findings.map((finding) => {
    if (!finding.fieldValues?.[id]) return finding;
    const { [id]: removed, ...remaining } = finding.fieldValues;
    return { ...finding, fieldValues: Object.keys(remaining).length ? remaining : undefined };
  });
  return { customFields: customFields.length ? customFields : undefined, findings };
}

export function changeFieldValue(finding, field, input) {
  const value = input.trim();
  if (value && !validValue(field, value)) {
    if (field.type === "date") throw Error("Informe uma data válida.");
    if (field.type === "choice") throw Error("Escolha uma das opções do campo.");
    throw Error("Use até 500 caracteres no campo.");
  }
  if ((finding.fieldValues?.[field.id] ?? "") === value) return null;
  const fieldValues = { ...finding.fieldValues };
  if (value) fieldValues[field.id] = value;
  else delete fieldValues[field.id];
  return { fieldValues: Object.keys(fieldValues).length ? fieldValues : undefined };
}

export function matchesFieldFilters(finding, filters) {
  return filters.every(({ field, value }) => {
    const stored = finding.fieldValues?.[field.id] ?? "";
    return field.type === "text" ? folded(stored).includes(folded(value)) : stored === value;
  });
}

export function compareFieldValues(first, second, field) {
  const left = first.fieldValues?.[field.id];
  const right = second.fieldValues?.[field.id];
  if (left === right) return 0;
  if (!left || !right) return left ? -1 : 1;
  if (field.type === "choice") return field.options.indexOf(left) - field.options.indexOf(right);
  return sortLabels.compare(left, right);
}
