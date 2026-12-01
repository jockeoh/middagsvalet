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
const number = (s: string) => Number(s.replace(/\s+/g, "").replace(",", "."));
const amountEnd = /\s+(-?\d+(?:[.,]\d{2}))\s*(?:kr|SEK)?\s*$/i;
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
    reference:
      text.match(
        /(?:kvitto(?:nummer|nr|\s*#)|kvitto\s*nr\.?|kvitto(?=\s+\d))\s*[:#]?\s*([a-z\d-]{2,30})/i,
      )?.[1] ?? "",
    lines: [],
    notice: "",
  };
  let pendingName = "";
  for (const raw of rows) {
    const amt = raw.match(amountEnd);
    if (
      /rabatt|kupong|kampanjavdrag|medlemsavdrag|avdrag/i.test(raw) ||
      (amt && number(amt[1]) < 0)
    ) {
      draft.notice =
        "Rabatt eller retur finns på kvittot. Kontrollera nettobeloppen på berörda rader.";
      for (const l of draft.lines) {
        l.review = "Kontrollera rabatten";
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
      /(\d+[,.]?\d*)\s*(kg|hg|g)\s*(?:[x×@aà]|á)\s*\d+[,.]?\d*\s*(?:kr\s*)?\/\s*(?:kg|hg|g)/i,
    );
    const multi = label.match(
      /(\d+)\s*(?:st\s*)?[x×@àá]\s*\d+[,.]\d{2}(?:\s*kr(?:\/st)?)?/i,
    );
    let count = multi ? Number(multi[1]) : 1;
    if (multi) label = label.replace(multi[0], "");
    if (weight) {
      label = label.replace(weight[0], "");
      count = 1;
    }
    label = (label.trim() || pendingName).trim();
    pendingName = "";
    const packed = label.match(
      /(?:\s|^)(\d+(?:[,.]\d+)?)\s*(kg|hg|g|dl|cl|ml|l|st)\b/i,
    );
    const size = weight ?? packed;
    const n = size
      ? quantity({ name: label, amount: number(size[1]), unit: size[2] })
      : { amount: 1, unit: "st" };
    if (packed) label = label.replace(packed[0], "").trim();
    const name = cleanName(label).replace(/^[*\s]+|[*\s]+$/g, "");
    if (!name || !/[\p{L}]/u.test(name) || ignore.test(name)) continue;
    const review =
      draft.notice ||
      (!size ? "Ange förpackningsstorlek eller bekräfta styckvara." : "");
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
