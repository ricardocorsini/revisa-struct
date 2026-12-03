import { ref } from "./review.js";
import { referenceLocation } from "./finding-references.js";
import { findingConversation } from "./finding-conversation.js";
import { compareFieldValues, matchesFieldFilters } from "./custom-fields.js";

const authorName = ({ author }) => author.trim();
const authorOrder = new Intl.Collator("pt-BR");
const fold = (text) =>
  text.normalize("NFD").replace(/\p{M}+/gu, "").toLocaleLowerCase("pt-BR");

export function findingAuthors(findings) {
  return [...new Set(findings.map(authorName))].sort(authorOrder.compare);
}

export function filterFindings(
  findings, marks, {
    query = "", author = null, page = null, status = null, sort = "id", customFilters = [], customSort = null,
  },
) {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean).map((term) => {
    const reference = /^r-?(\d+)$/.exec(term);
    return reference ? Number(reference[1]) : term;
  });
  const onPage = page === null ? null : new Set(
    marks.filter((mark) => mark.page === page && mark.findingId !== null)
      .map(({ findingId }) => findingId),
  );
  const quotesByFinding = new Map();
  if (terms.length) {
    for (const { findingId, textAnchor } of marks) {
      if (findingId === null || !textAnchor) continue;
      if (!quotesByFinding.has(findingId)) quotesByFinding.set(findingId, []);
      quotesByFinding.get(findingId).push(textAnchor.quote);
    }
  }
  const matching = findings.filter((finding) => {
    const references = finding.references ?? [];
    if (onPage && finding.page !== page && !onPage.has(finding.id) &&
        !references.some((reference) => reference.page === page)) return false;
    if (author !== null && authorName(finding) !== author) return false;
    if (status !== null && finding.status !== status) return false;
    if (!matchesFieldFilters(finding, customFilters)) return false;
    if (!terms.length) return true;
    const text = fold([
      ref(finding.id), finding.author, finding.comment,
      ...findingConversation(finding).filter(({ field }) => field === "reply").map(({ value }) => value),
      ...(quotesByFinding.get(finding.id) ?? []),
      ...references.map(({ description }) => description),
    ].join(" "));
    return terms.every((term) =>
      typeof term === "number" ? finding.id === term : text.includes(term),
    );
  });
  return matching.sort((a, b) => {
    if (customSort) return compareFieldValues(a, b, customSort) || a.id - b.id;
    const pageDifference = sort === "page" && page === null ? a.page - b.page : 0;
    return pageDifference || a.id - b.id;
  });
}

export function findingLocation(finding, marks, requestedPage = finding.page) {
  const linked = marks.filter(({ findingId }) => findingId === finding.id);
  const requestedMark = linked.find(({ page }) => page === requestedPage);
  if (requestedMark) return markLocation(requestedMark);
  const reference = requestedPage !== finding.page &&
    finding.references?.find(({ page }) => page === requestedPage);
  if (reference) return { ...referenceLocation(reference), reference };
  const mark = linked.find(({ page }) => page === finding.page) ?? linked[0];
  if (!mark) return { page: finding.page, point: null };
  return markLocation(mark);
}

export function primaryFindingLocation(finding, mark) {
  return mark ? markLocation(mark) : { page: finding.page, point: null };
}

function markLocation(mark) {
  let [[left, top]] = mark.points;
  let right = left;
  let bottom = top;
  for (const [x, y] of mark.points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { page: mark.page, point: [(left + right) / 2, (top + bottom) / 2] };
}
