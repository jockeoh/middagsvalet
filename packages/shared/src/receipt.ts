import {
  cleanName,
  localDay,
  quantity,
  type Place,
  type Purchase,
  type Receipt,
  type Unit,
} from "./everyday";
export type DraftLine = Purchase & { review: string; selected: boolean };
export type DraftReceipt = Omit<Receipt, "lines"> & {
  lines: DraftLine[];
  notice: string;
};
function number(s: string) {
  const normalized = s.replace(/\s+/g, "").replace("−", "-").replace(",", ".");
  return normalized.endsWith("-") ? -Number(normalized.slice(0, -1)) : Number(normalized);
}
const amountEnd =
  /(?:^|\s)([-−]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)[.,]\d{2}[-−]?)\s*(?:kr|SEK)?\s*$/i;
const packSize = /(?:^|\s)(\d+(?:[,.]\d+)?)\s*(kg|hg|g|dl|cl|ml|l|st)\b/i;
const multiSize =
  /(?:^|\s)(\d+)\s*[x×*]\s*(\d+(?:[,.]\d+)?)\s*(kg|hg|g|dl|cl|ml|l|st)\b/i;
const referenceField =
  /\bkvitto(?:nummer|[ \t]*nr\.?|[ \t]*#|(?=[ \t]+\d))[ \t]*[:#]?[ \t]*([a-z\d][a-z\d./:-]{1,59})/i;
const dateOrTime = /^(?:\d{2,4}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?)$/;
const ignore =
  /^(?:pant|avrundning|summa|del.?summa|sub.?total|totalt?|att betala|betalt|betalning|kort|växel|kontant|moms|netto|brutto|visa|mastercard|swish|kassa|kvitto|org\.?\s*nr|transaktion|bonuspoäng|sparat|varav|tel\b|datum|saldo|medlemsnr|erhållet|tillbaka|change|total|tillgodo|bankkort|terminal|köp medges)/i;
export function parseReceipt(text: string): DraftReceipt {
  const rows = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const draft: DraftReceipt = {
    store:
      rows
        .find(
          (s) =>
            /willys|hemköp|ica\b|city\s*gross|lidl|coop/i.test(s) &&
            !amountEnd.test(s),
        )
        ?.slice(0, 100) ?? "",
    day: text.match(/\b(20\d\d-\d\d-\d\d)\b/)?.[1] ?? localDay(),
    reference: "",
    lines: [],
    notice: "",
  };
  let pendingName = "";
  for (const raw of rows) {
    if (!draft.reference) {
      const candidate = raw.match(referenceField)?.[1];
      if (candidate && !dateOrTime.test(candidate)) draft.reference = candidate;
    }
    const amt = raw.match(amountEnd);
    if (
      /rabatt|kupong|avdrag|\b(?:retur|makulering|makulera[dt])\b/i.test(raw) ||
      (amt && number(amt[1]) < 0)
    ) {
      draft.notice =
        "Rabatt eller retur finns på kvittot. Kontrollera nettobeloppen på berörda rader.";
      for (const l of draft.lines) {
        l.review = "Kontrollera rabatt eller retur";
        l.selected = false;
      }
      pendingName = "";
      continue;
    }
    if (ignore.test(raw) || raw === draft.store) {
      pendingName = "";
      continue;
    }
    if (!amt) {
      pendingName = /^[\p{L}][\p{L}\s\d.,%-]{1,65}$/u.test(raw) ? raw : "";
      continue;
    }
    let label = raw.slice(0, amt.index).trim();
    const weight = label.match(
      /(\d+[,.]?\d*)\s*(kg|hg|g)\s*[x×*@aàá]\s*\d+[,.]?\d*\s*(?:kr\s*)?\/\s*(?:kg|hg|g)/i,
    );
    const multi = label.match(
      /(?:^|\s)(\d+)\s*(?:st\s*)?[x×*@aàá]\s*\d+[,.]\d{2}(?!\d|\s*(?:kg|hg|g|dl|cl|ml|l|st)\b)(?:\s*kr(?:\/st)?)?/i,
    );
    let count = multi ? Number(multi[1]) : 1;
    if (multi) label = label.replace(multi[0], "");
    if (weight) {
      label = label.replace(weight[0], "");
      count = 1;
    }
    const precedingName = pendingName;
    pendingName = "";
    label = label.trim() || precedingName;
    const multipack = label.match(multiSize);
    if (multipack) count *= Number(multipack[1]);
    const packed = label.match(packSize);
    const size = weight ?? packed;
    const packAmount = multipack ? multipack[2] : size?.[1];
    const unit = multipack ? multipack[3] : size?.[2];
    const n = packAmount && unit
      ? quantity({ name: label, amount: number(packAmount), unit })
      : { amount: 1, unit: "st" };
    if (multipack) label = label.replace(multipack[0], "").trim();
    else if (packed) label = label.replace(packed[0], "").trim();
    const name = cleanName(label || precedingName).replace(/^[*\s]+|[*\s]+$/g, "");
    if (!name || !/[\p{L}]/u.test(name) || ignore.test(name)) continue;
    let review = draft.notice;
    if (!review && !packAmount)
      review = "Ange förpackningsstorlek eller bekräfta styckvara.";
    if (!review && /\d+[,.]\d{2}|\d\s*(?:st\b|[x×*@])|[x×*@]\s*\d/i.test(label))
      review = "Kontrollera antal och förpackningsstorlek.";
    draft.lines.push({
      name,
      count,
      pack: n.amount,
      unit: n.unit as Unit,
      paid: Math.round(number(amt[1]) * 100),
      place: guessPlace(name),
      review,
      selected: !review,
    });
  }
  return draft;
}
export function guessPlace(name: string): Place {
  if (/fryst|djupfryst/i.test(name)) return "Frys";
  return /mjölk|ägg|ost|grädde|filé|färs|yoghurt|smör|broccoli|morot|korv|lax|grönsak/i.test(
    name,
  )
    ? "Kyl"
    : "Skafferi";
}
