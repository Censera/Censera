"use strict";

const u = document.getElementById("u");
const t = document.getElementById("t");

function animateCount(element, value) {
  const number = Number(value).toLocaleString();
  const fragment = document.createDocumentFragment();

  element.classList.add("odometer");
  element.replaceChildren();

  for (const digit of number) {
    if (!/\d/.test(digit)) {
      const separator = document.createElement("span");
      separator.className = "odometer-separator";
      separator.textContent = digit;
      fragment.append(separator);
      continue;
    }

    const column = document.createElement("span");
    column.className = "odometer-digit";
    column.style.setProperty("--to", digit);

    const strip = document.createElement("span");
    strip.textContent = "0123456789";

    column.append(strip);
    fragment.append(column);
  }

  element.append(fragment);
}

if (u && t) {
  const request = fetch("/api/visitors", { cache: "no-store" })
    .then((response) => {
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return response.json();
    })
    .then((stats) => {
      animateCount(u, stats.uniques);
      animateCount(t, stats.total);
    })
    .catch((error) => {
      console.warn("Visitor:", error);
      animateCount(u, 0);
      animateCount(t, 0);
    });

  window.waitForPageLoad(request);
}
