function pixels(value) {
  return Number.parseFloat(value) || 0;
}

export async function setupLayout(main) {
  main.dataset.pretext = "unavailable";
  if (!("ResizeObserver" in window) || !Intl.Segmenter || !document.fonts) return;
  await document.fonts.ready;
  const { measureNaturalWidth, prepareWithSegments } = await import("./pretext.js");
  const rows = main.querySelectorAll("[data-fit-row]");
  const selects = main.querySelectorAll("select[data-fit-options]");
  const widths = new Map();
  const pending = new Set();
  let frame = 0;

  function preferredWidth(item, label = item.textContent.trim()) {
    const style = getComputedStyle(item);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const letterSpacing = pixels(style.letterSpacing);
    const key = JSON.stringify([label, font, letterSpacing]);
    if (!widths.has(key)) {
      if (widths.size >= 64) widths.clear();
      widths.set(key, measureNaturalWidth(prepareWithSegments(label, font, { letterSpacing })));
    }

    const icon = item.querySelector(".swatch, img");
    const adornment = icon ? icon.getBoundingClientRect().width + pixels(style.columnGap) : 0;
    return Math.max(pixels(style.minWidth), widths.get(key) + adornment
      + pixels(style.paddingLeft) + pixels(style.paddingRight)
      + pixels(style.borderLeftWidth) + pixels(style.borderRightWidth));
  }

  function fitsSideBySide(row) {
    const items = [...row.children].filter((item) => !item.hidden);
    if (items.length < 2 || row.clientWidth === 0) return true;
    const style = getComputedStyle(row);
    const innerWidth = row.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight);
    const rowGap = (items.length - 1) * pixels(style.columnGap);
    // Let rows grow vertically at the user's font size when one line won't fit.
    return items.reduce((width, item) => width + preferredWidth(item), rowGap) + 2 <= innerWidth;
  }

  function queue(row) {
    pending.add(row);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const results = [...pending].map((row) => [row, !fitsSideBySide(row)]);
      pending.clear();
      for (const [row, wrap] of results) row.toggleAttribute("data-wrap", wrap);
      main.dataset.pretext = "ready";
    });
  }

  const resize = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target.matches("select")) {
        const width = Math.max(...[...target.options].map((option) => preferredWidth(target, option.text))) + 24;
        target.style.setProperty("--option-width", `${Math.ceil(width)}px`);
      } else queue(target);
    }
  });
  const content = new MutationObserver((records) => {
    for (const { target } of records) {
      const element = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      const row = element?.closest("[data-fit-row]");
      if (row) queue(row);
    }
  });
  for (const row of rows) {
    resize.observe(row);
    content.observe(row, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ["hidden"],
    });
  }
  for (const select of selects) resize.observe(select);
}
