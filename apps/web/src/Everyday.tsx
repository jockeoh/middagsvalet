import { useEffect, useMemo, useRef, useState } from "react";
import {
  availableLeftovers,
  basket,
  cleanName,
  current,
  shoppingHorizon,
  daysBetween,
  dinnerShoppingNeeds,
  dinners,
  eachPrice,
  emptyDay,
  estimatedStock,
  forecasts,
  keyOf,
  localDay,
  money,
  packCost,
  qty,
  shiftDay,
  stockUp,
  storeName,
  stores,
  type DailyState,
  type Dish,
  type Household,
  type Need,
  type Offer,
  type Place,
  type ScoreContext,
  type Settings,
  type Unit,
} from "@middagsvalet/shared";
import { authedFetch, parseJson } from "./api";
import { ReceiptPanel } from "./ReceiptPanel";

type View = DailyState & {
  votes?: { profileId: string; dishId: string; reaction: string }[];
  restrictions?: Pick<
    Household["preferences"],
    "maxTimeMinutes" | "avoidAllergens" | "avoidIngredients"
  >;
};
type Tab = "Idag" | "Handla" | "Kvitto" | "Hemma";
type Market = {
  offers: Offer[];
  fetched: string | null;
  refreshing: boolean;
  failed: boolean;
};
const noOffers: Offer[] = [];
const textError = (e: unknown) =>
  e instanceof Error ? e.message : "Kunde inte läsa hushållet.";
const num = (n: number) =>
  n.toLocaleString("sv-SE", { maximumFractionDigits: 1 });
export function Everyday({
  token,
  household,
  dishes,
  context,
}: {
  token: string;
  household: Household;
  dishes: Dish[];
  context: ScoreContext;
}) {
  const params = new URLSearchParams(location.search);
  const [tab, setTab] = useState<Tab>(
    params.has("delning") || params.has("delningsfel") ? "Kvitto" : "Idag",
  );
  const [state, setState] = useState<View>(emptyDay),
    [ready, setReady] = useState(false),
    [market, setMarket] = useState<Market | null>(null);
  const [message, setMessage] = useState(
      params.has("delningsfel")
        ? "Delningen var tom eller för stor. Välj en fil under Kvitto."
        : "",
    ),
    [busy, setBusy] = useState(false);
  const [other, setOther] = useState(false),
    [left, setLeft] = useState(0),
    [otherId, setOtherId] = useState("");
  const [item, setItem] = useState<Need>({ name: "", amount: 1, unit: "st" }),
    [place, setPlace] = useState<Place>("Skafferi"),
    [until, setUntil] = useState("");
  const [cfg, setCfg] = useState<Settings | null>(null),
    [search, setSearch] = useState(""),
    [showFinds, setShowFinds] = useState(8);
  const inFlight = useRef(false),
    pendingCommands = useRef(new Map<string, string>());
  const path = "/households/" + household.id + "/daily";
  function adopt(s: DailyState) {
    setState((prev) => (s.version >= prev.version ? s : prev));
    setReady(true);
  }
  useEffect(() => {
    let active = true;
    async function poll() {
      try {
        const s = await parseJson<DailyState>(await authedFetch(token, path));
        if (active) adopt(s);
      } catch (e) {
        if (active) setMessage(textError(e));
      }
    }
    void poll();
    const timer = setInterval(poll, 10000);
    window.addEventListener("focus", poll);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", poll);
    };
  }, [token, path]);
  const needsMarket = tab === "Idag" || tab === "Handla";
  useEffect(() => {
    if (!needsMarket) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const m = await parseJson<Market>(
          await authedFetch(token, path + "/offers"),
        );
        if (active) {
          setMarket(m);
          if (m.refreshing) timer = setTimeout(load, 2500);
        }
      } catch {
        if (active)
          setMarket((previous) => ({
            offers: previous?.offers ?? [],
            fetched: previous?.fetched ?? null,
            refreshing: false,
            failed: true,
          }));
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [needsMarket, path, token]);
  async function command(action: object, success: string) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const key = JSON.stringify(action);
      let body = pendingCommands.current.get(key);
      if (!body) {
        // A household poll can advance the version after the server saved a command
        // whose response was lost. Retry that command with its original ID and version.
        body = JSON.stringify({ id: crypto.randomUUID(), version: state.version, action });
        pendingCommands.current.set(key, body);
      }
      const r = await authedFetch(token, path, {
        method: "POST",
        body,
      });
      if (r.status === 409) {
        pendingCommands.current.delete(key);
        adopt(await parseJson<DailyState>(await authedFetch(token, path)));
      }
      const result = await parseJson<{ state: DailyState; duplicate: boolean }>(
        r,
      );
      adopt(result.state);
      pendingCommands.current.delete(key);
      setMessage(result.duplicate ? "Redan registrerat i hushållet." : success);
      return true;
    } catch (e) {
      setMessage(textError(e));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const day = localDay();
  const horizon = useMemo(() => shoppingHorizon(state, day), [state, day]);
  const predictions = useMemo(
    () => forecasts(state, day, horizon),
    [state, day, horizon],
  );
  const estimated = useMemo(
    () => ({ ...state, stock: estimatedStock(state.stock, predictions, day) }),
    [state, predictions, day],
  );
  const offers = market?.offers ?? noOffers;
  const options = useMemo(() => {
    const mealContext: ScoreContext = {
      ...context,
      likesByProfile: {},
      dislikesByProfile: {},
      recentDishIds: estimated.meals.slice(-4).map((m) => m.dishId),
      recentProteinTags: [],
    };
    const seenVotes = new Set<string>();
    for (const v of estimated.votes ?? []) {
      const k = v.profileId + "|" + v.dishId;
      if (seenVotes.has(k)) continue;
      seenVotes.add(k);
      if (v.reaction === "like")
        (mealContext.likesByProfile[v.profileId] ??= []).push(v.dishId);
      if (v.reaction === "dislike")
        (mealContext.dislikesByProfile[v.profileId] ??= []).push(v.dishId);
    }
    return dinners(
      dishes,
      {
        ...household,
        preferences: { ...household.preferences, ...estimated.restrictions },
      },
      mealContext,
      estimated,
      day,
      offers,
    );
  }, [context, dishes, household, estimated, day, offers]);
  const chosen = options.find((o) => o.dish.id === state.choice) ?? options[0];
  const needs = dinnerShoppingNeeds(
    chosen?.dish,
    chosen?.leftovers ?? false,
    estimated,
    day,
    predictions,
    horizon,
    left,
  );
  const activeNeeds = needs.filter((n) => !state.checked.includes(keyOf(n)));
  const own = state.receipts.flatMap((r) => {
    const source = stores.find((s) =>
      [s.id, s.name, s.name.replace("Willys ", "Willys Karlskrona ")].some(
        (v) => cleanName(v) === cleanName(r.store),
      ),
    );
    if (!source) return [];
    return r.lines
      .filter((l) => l.count === 1)
      .map(
        (l) =>
          ({
            name: cleanName(l.name),
            brand: "",
            store: source.id,
            chain: source.chain,
            unit: l.unit,
            pack: l.pack,
            regular: l.paid,
            price: l.paid,
            bundle: 1,
            limit: null,
            member: false,
            deal: false,
            terms: "Uppskattning från eget kvitto",
            uncertain: false,
            day: r.day,
            until: shiftDay(r.day, 2),
            source: "",
          }) as Offer,
      );
  });
  const plan = basket(
    activeNeeds,
    [
      ...offers,
      ...own.filter(
        (o) =>
          !offers.some(
            (l) =>
              l.store === o.store && keyOf(l) === keyOf(o) && current(l, day),
          ),
      ),
    ],
    state.settings,
    day,
  );
  const advice =
    tab === "Handla"
      ? stockUp(state, offers, activeNeeds, day, predictions, plan.items)
      : [];
  const deals = offers
    .filter(
      (o) =>
        o.deal &&
        (o.name + " " + o.brand + " " + storeName(o.store))
          .toLocaleLowerCase("sv")
          .includes(search.toLocaleLowerCase("sv")),
    )
    .sort(
      (a, b) =>
        Number(current(b, day)) - Number(current(a, day)) ||
        a.name.localeCompare(b.name, "sv"),
    );
  function useItem(n: Need, p: Place = "Skafferi", u = "") {
    setItem({ ...n });
    setPlace(p);
    setUntil(u);
  }
  function editor() {
    return (
      <div className="fields">
        <label>
          Vara
          <input
            value={item.name}
            onChange={(e) => setItem({ ...item, name: e.target.value })}
          />
        </label>
        <label>
          Mängd
          <input
            type="number"
            step="any"
            min="0"
            value={item.amount}
            onChange={(e) =>
              setItem({ ...item, amount: Number(e.target.value) })
            }
          />
        </label>
        <label>
          Enhet
          <select
            value={item.unit}
            onChange={(e) => setItem({ ...item, unit: e.target.value as Unit })}
          >
            {["g", "ml", "st"].map((u) => (
              <option key={u}>{u}</option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  async function eat(
    kind: "outside" | "cooked" | "leftover",
    dishId: string,
    extra = 0,
  ) {
    if (
      await command(
        { type: "meal", kind, dishId, extra },
        "Måltiden är sparad.",
      )
    ) {
      setOther(false);
      setLeft(0);
    }
  }
  return (
    <div className="daily">
      <nav aria-label="Vardagsmat">
        {(["Idag", "Handla", "Kvitto", "Hemma"] as Tab[]).map((t) => (
          <button
            key={t}
            aria-current={tab === t ? "page" : undefined}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </nav>
      <div aria-live="polite">
        {message && <p className="notice">{message}</p>}
      </div>
      {!ready ? (
        <p role="status">Hämtar hushållet …</p>
      ) : (
        <>
          {tab === "Idag" && (
            <section className="panel everyday">
              <p className="eyebrow">MIDDAG FÖR TVÅ</p>
              <h2>{chosen?.dish.title ?? "Ingen passande rätt"}</h2>
              {chosen ? (
                <>
                  <p>{chosen.reason}</p>
                  <div className="row">
                    <strong>
                      {chosen.leftovers
                        ? "Färdiga rester"
                        : chosen.dish.timeMinutes + " min"}
                    </strong>
                    <button onClick={() => setTab("Handla")}>
                      Inköpslista · {activeNeeds.length} varor
                    </button>
                  </div>
                  <details>
                    <summary>Ingredienser och tillagning</summary>
                    <ul>
                      {chosen.dish.ingredients.map((i, k) => (
                        <li key={k}>
                          {i.name} · {qty(i)}
                        </li>
                      ))}
                    </ul>
                    <p>{chosen.dish.instructionsShort}</p>
                    {chosen.dish.sourceUrl && (
                      <a href={chosen.dish.sourceUrl}>Originalrecept</a>
                    )}
                  </details>
                  {!chosen.leftovers && (
                    <label>
                      Extra portioner att spara i kylen
                      <input
                        type="number"
                        min="0"
                        max="20"
                        value={left}
                        onChange={(e) =>
                          setLeft(Math.min(20, Math.max(0, Math.trunc(Number(e.target.value)))))
                        }
                      />
                    </label>
                  )}
                  <div className="row">
                    <button
                      className="solid"
                      disabled={busy}
                      onClick={() =>
                        void eat(
                          chosen.leftovers ? "leftover" : "cooked",
                          chosen.dish.id,
                          left,
                        )
                      }
                    >
                      Vi åt detta
                    </button>
                    <button
                      disabled={busy || options.length < 2}
                      onClick={() => {
                        const i = options.indexOf(chosen);
                        void command(
                          {
                            type: "choice",
                            dishId: options[(i + 1) % options.length].dish.id,
                          },
                          "Middagen är bytt.",
                        );
                      }}
                    >
                      Byt förslag
                    </button>
                  </div>
                </>
              ) : (
                <p>
                  Se över tid och preferenser eller lägg in fler godkända
                  recept.
                </p>
              )}
              <button onClick={() => setOther(!other)}>Vi åt annat</button>
              {other && (
                <div className="inset">
                  <button
                    disabled={busy}
                    onClick={() => void eat("outside", chosen?.dish.id ?? "")}
                  >
                    Vi åt ute
                  </button>
                  <label>
                    Annan middag
                    <select
                      value={otherId}
                      onChange={(e) => setOtherId(e.target.value)}
                    >
                      <option value="">Välj rätt</option>
                      {options.map((o) => (
                        <option key={o.dish.id} value={o.dish.id}>
                          {o.dish.title}
                          {o.leftovers ? " · rester" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    disabled={!otherId || busy}
                    onClick={() =>
                      void eat(
                        options.find((o) => o.dish.id === otherId)?.leftovers
                          ? "leftover"
                          : "cooked",
                        otherId,
                      )
                    }
                  >
                    Spara annan middag
                  </button>
                </div>
              )}
              {state.meals.length > 0 && (
                <small>
                  Senast registrerat · {state.meals.at(-1)?.day} ·{" "}
                  {state.meals.at(-1)?.kind === "outside"
                    ? "Mat utanför hemmet"
                    : dishes.find((d) => d.id === state.meals.at(-1)?.dishId)
                        ?.title}
                </small>
              )}
            </section>
          )}
          {tab === "Handla" && (
            <>
              <section className="panel everyday">
                <h2>Inköpslista</h2>
                <p>
                  {chosen?.dish.title ?? "Hushållets varor"} · även beräknade
                  behov inom {horizon} dagar.
                </p>
                {needs.length === 0 && (
                  <p>Inget att köpa enligt hushållets uppgifter.</p>
                )}
                {needs.map((n) => (
                  <div className="line" key={keyOf(n)}>
                    <label className="tick">
                      <input
                        type="checkbox"
                        checked={state.checked.includes(keyOf(n))}
                        disabled={busy}
                        onChange={(e) =>
                          void command(
                            {
                              type: "check",
                              key: keyOf(n),
                              checked: e.target.checked,
                            },
                            "Listan är uppdaterad.",
                          )
                        }
                      />
                      {n.name} · {qty(n)}
                    </label>
                    {predictions.find(
                      (p) => keyOf(p) === keyOf(n) && p.add > 0,
                    ) && <small>Beräknat vardagsbehov</small>}
                    <button
                      onClick={() => {
                        const batches = state.stock.filter(
                          (s) => keyOf(s) === keyOf(n),
                        );
                        const location = batches[0]?.place ?? "Skafferi";
                        const amount = batches
                          .filter((s) => s.place === location)
                          .reduce((v, s) => v + s.amount, 0);
                        useItem(
                          { ...n, amount },
                          location,
                          batches[0]?.until ?? "",
                        );
                        setTab("Hemma");
                      }}
                    >
                      Rätta lagret
                    </button>
                  </div>
                ))}
                <details>
                  <summary>Vardagsvaror på listan</summary>
                  {state.extras.map((n) => (
                    <button key={keyOf(n)} onClick={() => useItem(n)}>
                      {n.name} · {qty(n)}
                    </button>
                  ))}
                  {editor()}
                  <button
                    disabled={busy || !item.name.trim()}
                    onClick={() =>
                      void command(
                        { type: "extra", item },
                        "Vardagsvaran är uppdaterad.",
                      )
                    }
                  >
                    Spara mängd (0 tar bort)
                  </button>
                </details>
                <button onClick={() => setTab("Kvitto")}>Lägg in kvitto</button>
              </section>
              <section className="panel everyday">
                <h2>Butikskassen</h2>
                <p>
                  {market?.refreshing
                    ? "Hämtar lokala priser … "
                    : market?.failed
                      ? "En del källanrop misslyckades. "
                      : ""}
                  {plan.items.some((i) => !i.offer.source) &&
                    "Kassens pris bygger delvis på uppskattningar från egna kvitton. "}
                  Pris för {plan.items.length} av {activeNeeds.length} öppna
                  rader. Senaste hämtning{" "}
                  {market?.fetched
                    ? new Date(market.fetched).toLocaleString("sv-SE")
                    : "saknas"}
                  .
                </p>
                {plan.items.length > 0 && (
                  <>
                    <strong>{money(plan.total)} för prissatta varor</strong>
                    <p>
                      {plan.split
                        ? "Extra stopp sparar " +
                          money(plan.net) +
                          " efter stoppkostnaden " +
                          money(state.settings.stopCost) +
                          "."
                        : "Ett stopp för de jämförbara varorna."}
                    </p>
                    {plan.items.map((i) => (
                      <div className="line" key={keyOf(i.need)}>
                        <strong>
                          {storeName(i.offer.store)} · {i.offer.brand}{" "}
                          {i.offer.name}
                        </strong>
                        <span>
                          {i.packs} ×{" "}
                          {qty({ amount: i.offer.pack, unit: i.offer.unit })} ·{" "}
                          {money(i.cost)} · över{" "}
                          {qty({
                            ...i.need,
                            amount: i.packs * i.offer.pack - i.need.amount,
                          })}
                        </span>
                        <small>
                          {i.offer.terms} · {i.offer.day}{" "}
                          {i.offer.source && (
                            <a href={i.offer.source}>Matkollen</a>
                          )}
                        </small>
                      </div>
                    ))}
                  </>
                )}
                {plan.missing.length > 0 && (
                  <p>
                    Saknar pris i vald kasse för{" "}
                    {plan.missing.map((n) => n.name).join(", ")}. Butikerna
                    jämförs på samma prissatta rader.
                  </p>
                )}
                {plan.otherStores.map((i) => (
                  <p key={keyOf(i.need)}>
                    {i.need.name} finns prissatt hos {storeName(i.offer.store)}{" "}
                    för {money(i.cost)}. Besparingen för ytterligare stopp är
                    okänd.
                  </p>
                ))}
                <details
                  onToggle={(e) => {
                    if (e.currentTarget.open) setCfg({ ...state.settings });
                  }}
                >
                  <summary>Butik, medlemskap och extra stopp</summary>
                  {cfg && (
                    <>
                      <label>
                        Vanlig butik
                        <select
                          value={cfg.primary}
                          onChange={(e) =>
                            setCfg({ ...cfg, primary: e.target.value })
                          }
                        >
                          {stores.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Extra stopp kostar (kr)
                        <input
                          type="number"
                          min="0"
                          value={cfg.stopCost / 100}
                          onChange={(e) =>
                            setCfg({
                              ...cfg,
                              stopCost: Math.round(
                                Number(e.target.value) * 100,
                              ),
                            })
                          }
                        />
                      </label>
                      <label>
                        Lediga förpackningsplatser i frysen
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={cfg.freezerSlots}
                          onChange={(e) =>
                            setCfg({
                              ...cfg,
                              freezerSlots: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      {[...new Set(stores.map((s) => s.chain))].map((c) => (
                        <label key={c} className="tick">
                          <input
                            type="checkbox"
                            checked={cfg.memberships.includes(c)}
                            onChange={(e) =>
                              setCfg({
                                ...cfg,
                                memberships: e.target.checked
                                  ? [...cfg.memberships, c]
                                  : cfg.memberships.filter((v) => v !== c),
                              })
                            }
                          />
                          Medlem i {c}
                        </label>
                      ))}
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command(
                            { type: "settings", settings: cfg },
                            "Butiksval sparade.",
                          )
                        }
                      >
                        Spara butiksval
                      </button>
                    </>
                  )}
                </details>
              </section>
              <section className="panel everyday">
                <h2>Köpa extra?</h2>
                {advice.length ? (
                  advice.map((a) => (
                    <div className="line" key={a.offer.source}>
                      <strong>
                        {a.count} extra förpackningar · {a.offer.brand}{" "}
                        {a.offer.name}
                      </strong>
                      <span>
                        {storeName(a.offer.store)} · köp senast{" "}
                        {a.offer.until || a.offer.day}. Spara cirka{" "}
                        {money(a.saving)}.
                      </span>
                      <small>
                        {a.reason}{" "}
                        {a.freeze
                          ? "Frys in " + a.freeze + " förpackningar."
                          : ""}
                      </small>
                    </div>
                  ))
                ) : (
                  <p>
                    Inget extra köp rekommenderas. Råden kräver jämförbara
                    kvitton från minst tre köpdagar, ett lägre pris och plats
                    för varorna.
                  </p>
                )}
              </section>
              <section className="panel everyday">
                <h2>Lokala erbjudanden</h2>
                <label>
                  Sök bland hämtade varor
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setShowFinds(8);
                    }}
                  />
                </label>
                {!deals.length && (
                  <p>Inga erbjudanden att visa i det hämtade urvalet.</p>
                )}
                {deals.slice(0, showFinds).map((o) => (
                  <article className="line" key={o.store + o.source}>
                    <strong>
                      {o.brand} {o.name}
                    </strong>
                    <span>
                      {storeName(o.store)} · {o.terms || money(o.price)}{" "}
                      {o.member ? "· medlemspris" : ""}
                    </span>
                    <small>
                      {o.pack
                        ? qty({ unit: o.unit, amount: o.pack })
                        : "Oklar förpackning"}
                      {o.pack > 0 && !o.uncertain
                        ? " · " + eachPrice(o.price / o.bundle, o.pack, o.unit)
                        : ""}{" "}
                      {o.regular !== null
                        ? "· ordinarie " + money(o.regular)
                        : ""}{" "}
                      ·{" "}
                      {o.until
                        ? "gäller t.o.m. " + o.until
                        : "slutdatum saknas"}
                    </small>
                    <small>
                      {current(o, day) ? "Avläst " : "Äldre pris, avläst "}
                      {o.day} · <a href={o.source}>Matkollen</a>
                      {o.uncertain ? " · kontrollera villkoren" : ""}
                    </small>
                    {o.pack > 0 && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          void command(
                            {
                              type: "extra",
                              item: {
                                name: cleanName(o.brand + " " + o.name),
                                unit: o.unit,
                                amount: o.pack * o.bundle,
                              },
                            },
                            "Varan är tillagd.",
                          )
                        }
                      >
                        Lägg på listan
                      </button>
                    )}
                  </article>
                ))}
                {deals.length > showFinds && (
                  <button onClick={() => setShowFinds(showFinds + 12)}>
                    Visa fler erbjudanden
                  </button>
                )}
              </section>
            </>
          )}
          {tab === "Kvitto" && (
            <ReceiptPanel
              token={token}
              path={path}
              busy={busy}
              save={(r) =>
                command({ type: "receipt", receipt: r }, "Kvitto sparat.")
              }
            />
          )}
          {tab === "Hemma" && (
            <section className="panel everyday">
              <h2>Hemma</h2>
              <p>
                Kvitton fyller på. Registrerade middagar och era rättelser
                uppdaterar mängderna.
              </p>
              {availableLeftovers(state, undefined, day).map((l, i) => (
                <p key={i}>
                  Rester · {dishes.find((d) => d.id === l.dishId)?.title} ·{" "}
                  {l.portions} portioner från {l.day}
                </p>
              ))}
              {!state.stock.length && <p>Inga varor registrerade ännu.</p>}
              {state.stock.map((s, i) => (
                <div className="line" key={i}>
                  <strong>
                    {s.name} · {qty(s)}
                  </strong>
                  <small>
                    {s.place} ·{" "}
                    {daysBetween(s.updated, day) > 7
                      ? "osäker mängd"
                      : "senast registrerad"}{" "}
                    {s.updated} · planeringsdatum {s.until || "saknas"}
                  </small>
                  <button
                    onClick={() =>
                      useItem(
                        {
                          ...s,
                          amount: state.stock
                            .filter(
                              (t) =>
                                keyOf(t) === keyOf(s) && t.place === s.place,
                            )
                            .reduce((v, t) => v + t.amount, 0),
                        },
                        s.place,
                        s.until,
                      )
                    }
                  >
                    Rätta {s.name}
                  </button>
                </div>
              ))}
              <h3>Hur länge räcker det?</h3>
              {predictions.length ? (
                predictions.map((p) => (
                  <div className="line" key={keyOf(p)}>
                    <strong>{p.name}</strong>
                    <span>
                      {p.rate
                        ? "Ungefär " +
                          qty({ ...p, amount: p.estimate }) +
                          " kvar. Kan ta slut " +
                          p.low +
                          "–" +
                          p.high +
                          "."
                        : p.reason}
                    </span>
                    {p.rate > 0 && (
                      <small>
                        {p.confidence} · {p.reason} {num(p.rate)} {p.unit}/dag.
                      </small>
                    )}
                  </div>
                ))
              ) : (
                <p>Prognoser kommer när ni registrerar inköp.</p>
              )}
              <h3>Rätta eller flytta en vara</h3>
              {editor()}
              <div className="fields">
                <label>
                  Förvaring
                  <select
                    value={place}
                    onChange={(e) => setPlace(e.target.value as Place)}
                  >
                    {["Kyl", "Frys", "Skafferi"].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Planeringsdatum
                  <input
                    type="date"
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                </label>
              </div>
              <div className="row">
                <button
                  disabled={busy || !item.name.trim()}
                  onClick={() =>
                    void command(
                      { type: "stock", item, place, until },
                      "Mängden är rättad.",
                    )
                  }
                >
                  Spara kvarvarande mängd
                </button>
                <button
                  disabled={busy || !item.name.trim()}
                  onClick={() =>
                    void command(
                      {
                        type: "stock",
                        item: { ...item, amount: 0 },
                        place,
                        until: "",
                      },
                      "Markerat som slut på vald plats.",
                    )
                  }
                >
                  Slut här
                </button>
                {place !== "Frys" && (
                  <button
                    disabled={busy || !item.name.trim() || !item.amount}
                    onClick={() =>
                      void command(
                        {
                          type: "freeze",
                          item,
                          from: place,
                          until: shiftDay(day, 60),
                        },
                        "Flyttat till frysen.",
                      )
                    }
                  >
                    Frys in mängden
                  </button>
                )}
              </div>
              <small>Planeringsdatum och prognoser är uppskattningar.</small>
            </section>
          )}
        </>
      )}
    </div>
  );
}
