import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import "./tokens.css";
import "./site-shell-embed.css";
import { AuthProvider } from "./context/AuthContext";
import { CatalogModeProvider } from "./context/CatalogModeContext";
import { SiteNavProvider } from "./context/SiteNavProvider";
import { SiteHeader } from "./components/SiteHeader/SiteHeader";

const rootEl = document.getElementById("site-shell-root");
if (rootEl) {
  const disclosureSelector = "[jscontroller=sGwD4d].qUO6Ue";
  const disclosureControlSelector = ".uArJ5e[role=button]";

  const getDisclosureHeader = (disclosure: HTMLElement): HTMLElement | null => {
    const header = disclosure.firstElementChild;
    return header instanceof HTMLElement && header.classList.contains("Kzv0Me")
      ? header
      : null;
  };

  const toggleDisclosure = (disclosure: HTMLElement) => {
    const isCollapsed = disclosure.classList.contains("vhaaFf");
    disclosure.classList.toggle("vhaaFf", !isCollapsed);

    const activeElement = document.activeElement;
    if (
      activeElement instanceof HTMLElement &&
      disclosure.contains(activeElement) &&
      activeElement.matches(disclosureControlSelector)
    ) {
      const nextControlSelector = isCollapsed ? ".amZmwc" : ".zGbri";
      disclosure
        .querySelector<HTMLElement>(`${disclosureControlSelector}${nextControlSelector}`)
        ?.focus();
    }
  };

  // The Sites runtime is removed from mirrored pages, so reproduce its card
  // disclosure behavior with delegation. This also covers cards added by a
  // later content sync without rewriting the mirrored HTML.
  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element)) return;

      const disclosure = event.target.closest<HTMLElement>(disclosureSelector);
      if (!disclosure) return;
      const header = getDisclosureHeader(disclosure);
      if (!header) return;

      const control = event.target.closest(disclosureControlSelector);
      if (control && header.contains(control)) {
        toggleDisclosure(disclosure);
        return;
      }

      if (!header.contains(event.target)) return;

      // Links and other controls embedded in a card header keep their normal
      // behavior; the decorative image/text area toggles the disclosure.
      if (
        event.target.closest(
          'a, button, input, select, textarea, [role="button"], [contenteditable="true"]',
        )
      ) {
        return;
      }

      toggleDisclosure(disclosure);
    },
    true,
  );

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (!(event.target instanceof Element)) return;

      const control = event.target.closest<HTMLElement>(disclosureControlSelector);
      const disclosure = control?.closest<HTMLElement>(disclosureSelector);
      const header = disclosure && getDisclosureHeader(disclosure);
      if (!control || !disclosure || !header?.contains(control) || event.repeat) return;

      event.preventDefault();
      toggleDisclosure(disclosure);
    },
    true,
  );

  // On static content-mirror pages there is no React Router handling navigation,
  // so any anchor click inside the shell must trigger a real full-page load.
  // Intercept in the capture phase (before React's synthetic event handlers).
  rootEl.addEventListener(
    "click",
    (e) => {
      const anchor = (e.target as Element).closest("a[href]");
      if (
        anchor instanceof HTMLAnchorElement &&
        !anchor.getAttribute("href")?.startsWith("#")
      ) {
        e.preventDefault();
        window.location.href = anchor.href;
      }
    },
    true,
  );

  // MemoryRouter instead of BrowserRouter: the embed runs on static pages
  // (e.g. /calendario/) whose URLs don't start with the /ludoteca basename.
  // React Router v7's BrowserRouter refuses to render in that situation.
  // MemoryRouter ignores the actual URL, so the Router always renders, and
  // basename="/ludoteca" still makes <Link> hrefs resolve to /ludoteca/….
  // Navigation is handled by the capture-phase click listener above anyway.
  createRoot(rootEl).render(
    <StrictMode>
      <MemoryRouter basename="/ludoteca" initialEntries={["/ludoteca/"]}>
        <AuthProvider>
          <CatalogModeProvider>
            <SiteNavProvider>
              <SiteHeader />
            </SiteNavProvider>
          </CatalogModeProvider>
        </AuthProvider>
      </MemoryRouter>
    </StrictMode>,
  );
}
