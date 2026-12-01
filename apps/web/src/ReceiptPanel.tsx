import { useEffect, useState } from "react";
import {
  parseReceipt,
  localDay,
  stores,
  type DraftLine,
  type DraftReceipt,
  type Receipt,
} from "@middagsvalet/shared";
import { authedFetch, parseJson } from "./api";

interface Props {
  token: string;
  path: string;
  busy: boolean;
  save: (r: Receipt) => Promise<boolean>;
}
export function ReceiptPanel({ token, path, busy, save }: Props) {
  const [raw, setRaw] = useState(""),
    [draft, setDraft] = useState<DraftReceipt | null>(null);
  const [message, setMessage] = useState(""),
    [reading, setReading] = useState(false);
  const [shareAttempt, setShareAttempt] = useState(0),
    [canRetryShare, setCanRetryShare] = useState(false);
  function preview(text: string) {
    setRaw(text);
    const d = parseReceipt(text);
    setDraft(d);
    setMessage(
      d.lines.length
        ? ""
        : "Inga varurader kunde tydas. Lägg till en rad eller ändra texten.",
    );
  }
  async function read(file: File, active = () => true) {
    setReading(true);
    setMessage("");
    try {
      if (file.size > 8 * 1024 * 1024)
        throw new Error("Filen får vara högst 8 MB.");
      if (file.type === "text/plain" || /\.txt$/i.test(file.name)) {
        const text = await file.text();
        if (active()) preview(text);
        return true;
      }
      const response = await authedFetch(token, path + "/file", {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      const result = await parseJson<{ text: string }>(response);
      if (active()) preview(result.text);
      return true;
    } catch (e) {
      if (active()) setMessage((e as Error).message);
      return false;
    } finally {
      if (active()) setReading(false);
    }
  }
  useEffect(() => {
    const url = new URL(location.href),
      id = url.searchParams.get("delning");
    if (!id || !("caches" in window)) return;
    let active = true;
    setCanRetryShare(false);
    void (async () => {
      const cache = await caches.open("middagsvalet-delning");
      const key = "/delat/" + encodeURIComponent(id);
      const r = await cache.match(key);
      if (!active) return;
      if (!r || Date.now() - Number(r.headers.get("x-created")) > 900000) {
        await cache.delete(key);
        if (!active) return;
        url.searchParams.delete("delning");
        history.replaceState(null, "", url);
        setMessage("Delningen har gått ut. Dela kvittot igen.");
        return;
      }
      const blob = await r.blob();
      if (!active) return;
      const ok = await read(
        new File(
          [blob],
          r.headers.get("x-text") === "1" ? "kvitto.txt" : "kvitto",
          { type: blob.type },
        ),
        () => active,
      );
      if (active) setCanRetryShare(!ok);
    })().catch(() => {
      if (active) {
        setMessage("Delningen kunde inte öppnas. Försök igen eller välj en fil.");
        setCanRetryShare(true);
      }
    });
    return () => {
      active = false;
    };
  }, [path, token, shareAttempt]);
  function edit(i: number, patch: Partial<DraftLine>) {
    if (draft)
      setDraft({
        ...draft,
        lines: draft.lines.map((l, index) =>
          index === i ? { ...l, ...patch } : l,
        ),
      });
  }
  async function submit() {
    if (!draft) return;
    const lines = draft.lines
      .filter((l) => l.selected)
      .map(({ selected, review, ...l }) => l);
    if (!draft.store.trim() || !draft.day || !lines.length) {
      setMessage("Ange butik och köpdatum och välj minst en varurad.");
      return;
    }
    if (
      lines.some(
        (l) =>
          !l.name.trim() ||
          !(
            l.paid > 0 &&
            l.pack > 0 &&
            Number.isInteger(l.count) &&
            l.count > 0
          ),
      )
    ) {
      setMessage(
        "Kontrollera valda raders namn, antal, storlek och betalt belopp.",
      );
      return;
    }
    if (
      await save({
        store: draft.store,
        day: draft.day,
        reference: draft.reference,
        lines,
      })
    ) {
      setDraft(null);
      setRaw("");
      setMessage("Kvittot är behandlat. Se hushållets varor under Hemma.");
      setCanRetryShare(false);
      const url = new URL(location.href);
      const id = url.searchParams.get("delning");
      if (id) {
        url.searchParams.delete("delning");
        history.replaceState(null, "", url);
        if ("caches" in window) {
          void caches.open("middagsvalet-delning")
            .then((cache) => cache.delete("/delat/" + encodeURIComponent(id)))
            .catch(() => {});
        }
      }
    }
  }
  return (
    <section className="panel everyday">
      <h2>Kvitto</h2>
      <p>
        Klistra in text, välj ett foto eller öppna en textbaserad PDF. Granska
        varorna innan de läggs till hemma.
      </p>
      <label>
        Kvittotext
        <textarea
          value={raw}
          rows={5}
          onChange={(e) => setRaw(e.target.value)}
        />
      </label>
      <div className="row">
        <button disabled={!raw.trim() || reading} onClick={() => preview(raw)}>
          Tolka text
        </button>
        <label className="upload">
          Välj bild eller fil
          <input
            type="file"
            disabled={busy || reading}
            accept="image/png,image/jpeg,image/webp,application/pdf,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void read(f);
              e.target.value = "";
            }}
          />
        </label>
        <label className="upload">
          Ta foto
          <input
            type="file"
            disabled={busy || reading}
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void read(f);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <small>
        På enheter som stöder det kan ni dela till den installerade appen.
        Kvittot kopplas till ett hushåll först när ni bekräftar.
      </small>
      <p role="status">{reading ? "Läser kvittot …" : message}</p>
      {canRetryShare && (
        <button disabled={reading || busy} onClick={() => setShareAttempt((n) => n + 1)}>
          Läs den delade filen igen
        </button>
      )}
      {draft && (
        <>
          <h3>Granska kvittot</h3>
          <label>
            Butik
            <input
              list="butiker"
              value={draft.store}
              onChange={(e) => setDraft({ ...draft, store: e.target.value })}
            />
          </label>
          <datalist id="butiker">
            {stores.map((s) => (
              <option key={s.id}>{s.name}</option>
            ))}
          </datalist>
          <div className="fields">
            <label>
              Köpdatum
              <input
                type="date"
                max={localDay()}
                value={draft.day}
                onChange={(e) => setDraft({ ...draft, day: e.target.value })}
              />
            </label>
            <label>
              Kvittonummer (valfritt)
              <input
                value={draft.reference}
                onChange={(e) =>
                  setDraft({ ...draft, reference: e.target.value })
                }
              />
            </label>
          </div>
          {draft.notice && <p>{draft.notice}</p>}
          {draft.lines.map((l, i) => (
            <fieldset key={i}>
              <legend>Varurad {i + 1}</legend>
              <label className="tick">
                <input
                  type="checkbox"
                  checked={l.selected}
                  onChange={(e) => edit(i, { selected: e.target.checked })}
                />{" "}
                Ta med raden
              </label>
              {l.review && <small>{l.review}</small>}
              <label>
                Varunamn
                <input
                  value={l.name}
                  onChange={(e) => edit(i, { name: e.target.value })}
                />
              </label>
              <div className="fields">
                <label>
                  Antal förpackningar
                  <input
                    type="number"
                    min="1"
                    value={l.count || ""}
                    onChange={(e) => edit(i, { count: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Mängd per förpackning
                  <input
                    type="number"
                    min=".001"
                    step="any"
                    value={l.pack || ""}
                    onChange={(e) => edit(i, { pack: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Enhet
                  <select
                    aria-label="Enhet"
                    value={l.unit}
                    onChange={(e) =>
                      edit(i, { unit: e.target.value as DraftLine["unit"] })
                    }
                  >
                    {["g", "ml", "st"].map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Radbelopp efter rabatt (kr)
                  <input
                    type="number"
                    step=".01"
                    min=".01"
                    value={l.paid / 100 || ""}
                    onChange={(e) =>
                      edit(i, {
                        paid: Math.round(Number(e.target.value) * 100),
                      })
                    }
                  />
                </label>
                <label>
                  Förvaring
                  <select
                    value={l.place}
                    onChange={(e) =>
                      edit(i, { place: e.target.value as DraftLine["place"] })
                    }
                  >
                    {["Kyl", "Frys", "Skafferi"].map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </label>
              </div>
            </fieldset>
          ))}
          <button
            onClick={() =>
              setDraft({
                ...draft,
                lines: [
                  ...draft.lines,
                  {
                    name: "",
                    count: 1,
                    pack: 1,
                    unit: "st",
                    paid: 0,
                    place: "Skafferi",
                    review: "",
                    selected: true,
                  },
                ],
              })
            }
          >
            Lägg till varurad
          </button>
          <button
            className="cta"
            disabled={busy || reading}
            onClick={() => void submit()}
          >
            Bekräfta kvitto
          </button>
        </>
      )}
    </section>
  );
}
