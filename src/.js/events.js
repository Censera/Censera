
(() => {
    const KEY = "events";
    const params = new URLSearchParams(location.search);
    const forced = params.get("event");
    const debug = params.has("debug");

    const events = [
        {
            name: "pain",
            chance: 0.02,

            start() {
                const walker = document.createTreeWalker(
                    document.body,
                    NodeFilter.SHOW_TEXT
                );

                const originals = new Map();
                let node;

                while ((node = walker.nextNode())) {
                    if (!node.textContent.trim()) continue;

                    originals.set(node, node.textContent);
                    node.textContent = "A\u200B".repeat(node.textContent.length);
                }

                return () => {
                    for (const [node, text] of originals) {
                        if (node.isConnected) node.textContent = text;
                    }
                };
            }
      },
      {
          name: "fih",
          chance: .01,

          start() {
              const script = document.createElement("script");

              script.type = "module";
              script.src = "/.js/fih.js";

              document.body.appendChild(script);

              return () => {
                  document.getElementById("fih")?.remove();
              };
          }
      }
    ];

    function select() {
        const available = events.filter(
            event => Math.random() < event.chance
        );

        if (!available.length) return "none";

        return available[
            Math.floor(Math.random() * available.length)
        ].name;
    }

    function init() {
        let event = null;

        if (forced === "none") return;

        if (forced)
            event = events.find(item => item.name === forced);
        else if (!debug) {
            let selected = sessionStorage.getItem(KEY);

            if (selected === null) {
                selected = select();
                sessionStorage.setItem(KEY, selected);
            }

            event = events.find(item => item.name === selected);
        }

        if (!event) return;

        console.info(`[events] ${event.name}`);
        event.start();
    }

    if (document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", init, { once: true });
    else
        init();
})();
