const name = "middagsvalet-delning";
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  const request = event.request,
    url = new URL(request.url);
  if (
    request.method !== "POST" ||
    url.origin !== self.location.origin ||
    url.pathname !== "/ta-emot"
  )
    return;
  event.respondWith(
    (async () => {
      const data = await request.formData(),
        file = data.get("file");
      const part =
        file instanceof File && file.size
          ? file
          : new Blob([String(data.get("text") || data.get("title") || "")], {
              type: "text/plain",
            });
      if (part.size > 8 * 1024 * 1024 || !part.size)
        return Response.redirect(url.origin + "/?delningsfel=1", 303);
      const cache = await caches.open(name),
        id = crypto.randomUUID();
      for (const key of await cache.keys()) {
        const old = await cache.match(key);
        if (Date.now() - Number(old.headers.get("x-created")) > 900000)
          await cache.delete(key);
      }
      await cache.put(
        "/delat/" + id,
        new Response(part, {
          headers: {
            "Content-Type": part.type,
            "x-created": String(Date.now()),
            "x-text": part.type === "text/plain" ? "1" : "0",
          },
        }),
      );
      return Response.redirect(url.origin + "/?delning=" + id, 303);
    })(),
  );
});
