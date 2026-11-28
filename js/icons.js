// A small, local set of decorative interface icons. No network requests.
const ICON_PATHS = Object.freeze({
  "link-outline": "m10 13 4-4M8 16H6a4 4 0 0 1-3-7l4-4a4 4 0 0 1 6 0l1 1m-4 12 1 1a4 4 0 0 0 6 0l4-4a4 4 0 0 0-3-7h-2",
  "unlink-outline": "m3 3 18 18M8 16H6a4 4 0 0 1-3-7l2-2m5-2a4 4 0 0 1 3 0l1 1m-4 12 1 1a4 4 0 0 0 6 0l2-2m2-5a4 4 0 0 0-4-4h-1",
  "eye-outline": "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  "eye-off-outline": "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM3 3l18 18",
  "trash-outline": "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  "changes-outline": "M4 5h16v15H4V5Zm4-3v5m8-5v5M8 11h8m-8 4h5",
  "person-outline": "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2",
  "sun-outline": "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  "contrast-outline": "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18",
  "book-outline": "M12 5C9 3 5 3 3 4v15c3-1 6-1 9 1m0-15c3-2 7-2 9-1v15c-3-1-6-1-9 1V5Z",
  "stats-outline": "M4 20h16M6 16V9h3v7M11 16V4h3v12M16 16v-5h3v5",
  "calendar-outline": "M5 4h14v17H5V4Zm3-2v4m8-4v4M5 9h14m-11 4h2m4 0h2m-8 4h2m4 0h2",
  "log-out-outline": "M10 4H4v16h6M9 12h12m-5-5 5 5-5 5",
  "create-outline": "M12 5H4v15h15v-8M10 14l1-4L19 2l3 3-8 8-4 1Z",
  "help-outline": "M8 8a4 4 0 1 1 7 2.6C13 12 12 12.5 12 15m0 4h.01",
  "alert-outline": "M12 4v10m0 5h.01",
  "refresh-outline": "M20 4v6h-6M20 10a8 8 0 1 0-1 8",
  "chevron-back-outline": "m15 5-7 7 7 7",
  "chevron-forward-outline": "m9 5 7 7-7 7",
  "play-back-outline": "M5 5v14m14-14-9 7 9 7V5Z",
  "play-forward-outline": "M19 5v14M5 5l9 7-9 7V5Z",
  "close-outline": "m6 6 12 12M6 18 18 6",
  "checkmark-outline": "m4 12 5 5L20 6",
  "headset-outline": "M4 13v-2a8 8 0 0 1 16 0v2M4 13h3v6H5a1 1 0 0 1-1-1v-5Zm16 0h-3v6h2a1 1 0 0 0 1-1v-5Zm-3 6c0 2-2 3-5 3",
  "send-outline": "m3 11 18-8-8 18-2-7-8-3Zm8 3 10-11",
  "menu-outline": "M4 7h16M4 12h16M4 17h16",
  "more-outline": "M6 12h.01M12 12h.01M18 12h.01",
  "documents-outline": "M7 3h10l3 3v15H7V3Zm10 0v4h3M4 7v14h12M10 11h7m-7 4h7",
  "attach-outline": "M9 17.5 17.5 9a3 3 0 0 0-4.2-4.2l-9 9a5 5 0 0 0 7.1 7.1l8.1-8.1M8 16l8.4-8.4",
  "download-outline": "M12 3v12m-5-5 5 5 5-5M5 20h14",
  "image-outline": "M4 4h16v16H4V4Zm3 12 4-4 3 3 2-2 4 4M8 9h.01",
  "video-outline": "M4 6h11v12H4V6Zm11 4 5-3v10l-5-3",
  "phone-outline": "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm3 15h2",
  "desktop-outline": "M3 4h18v13H3V4Zm9 13v4m-4 0h8",
});

function registerIcons() {
  if (customElements.get("school-icon")) return;
  customElements.define("school-icon", class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("aria-hidden", "true");
      const path = ICON_PATHS[this.getAttribute("name")];
      if (!path) return;
      const halfFill = this.getAttribute("name") === "contrast-outline" ? '<path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/>' : "";
      this.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false">${halfFill}<path d="${path}"/></svg>`;
    }
  });
}

export { registerIcons };
