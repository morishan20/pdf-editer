// Only in the test copy of the iPhone app: runs what test/device.js sends and posts back the result.
(async () => {
  const server = "http://127.0.0.1:4799/";
  const Run = (async () => {}).constructor;
  for (;;) {
    try {
      const { id, code } = await (await fetch(server, { cache: "no-store" })).json();
      const answer = await new Run(code)().then((value) => ({ id, value }), (e) => ({ id, error: String((e && e.message) || e) }));
      await fetch(server, { method: "POST", body: JSON.stringify(answer), keepalive: true });
    } catch (e) { await new Promise((r) => setTimeout(r, 300)); }
  }
})();
