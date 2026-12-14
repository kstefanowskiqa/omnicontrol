import { useEffect } from "react";
import type { AppLanguage } from "../lib/api";
import { translatePlToEn } from "../lib/i18n";

const TRANSLATABLE_ATTRS = ["title", "placeholder", "aria-label"] as const;
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT"]);

const origTextMap = new WeakMap<Text, string>();
const lastWrittenTextMap = new WeakMap<Text, string>();
const origAttrMap = new WeakMap<Element, Record<string, string>>();
const lastWrittenAttrMap = new WeakMap<Element, Record<string, string>>();

function translateTextNode(node: Text): void {
  const parentTag = node.parentElement?.tagName;
  if (parentTag && SKIP_TAGS.has(parentTag)) return;

  const current = node.nodeValue ?? "";
  if (!current.trim()) return;
  if (lastWrittenTextMap.get(node) === current) return;

  const translated = translatePlToEn(current);
  if (translated !== current) {
    origTextMap.set(node, current);
    lastWrittenTextMap.set(node, translated);
    node.nodeValue = translated;
  } else {
    origTextMap.delete(node);
    lastWrittenTextMap.delete(node);
  }
}

function restoreTextNode(node: Text): void {
  const orig = origTextMap.get(node);
  if (orig !== undefined && node.nodeValue === lastWrittenTextMap.get(node)) {
    node.nodeValue = orig;
  }
  origTextMap.delete(node);
  lastWrittenTextMap.delete(node);
}

function translateElementAttrs(el: Element): void {
  if (SKIP_TAGS.has(el.tagName)) return;
  for (const attr of TRANSLATABLE_ATTRS) {
    const current = el.getAttribute(attr);
    if (!current) continue;

    const lastMap = lastWrittenAttrMap.get(el);
    if (lastMap?.[attr] === current) continue;

    const translated = translatePlToEn(current);
    if (translated !== current) {
      const origs = origAttrMap.get(el) ?? {};
      origs[attr] = current;
      origAttrMap.set(el, origs);

      const written = lastMap ?? {};
      written[attr] = translated;
      lastWrittenAttrMap.set(el, written);

      el.setAttribute(attr, translated);
    } else if (origAttrMap.has(el)) {
      delete origAttrMap.get(el)![attr];
      if (lastMap) delete lastMap[attr];
    }
  }
}

function restoreElementAttrs(el: Element): void {
  const origs = origAttrMap.get(el);
  const written = lastWrittenAttrMap.get(el);
  if (origs && written) {
    for (const attr of TRANSLATABLE_ATTRS) {
      if (origs[attr] !== undefined && el.getAttribute(attr) === written[attr]) {
        el.setAttribute(attr, origs[attr]);
      }
    }
  }
  origAttrMap.delete(el);
  lastWrittenAttrMap.delete(el);
}

function walkSubtree(root: Node, mode: "translate" | "restore"): void {
  if (root.nodeType === Node.TEXT_NODE) {
    if (mode === "translate") translateTextNode(root as Text);
    else restoreTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;

  const el = root as Element;
  if (SKIP_TAGS.has(el.tagName)) return;

  if (mode === "translate") translateElementAttrs(el);
  else restoreElementAttrs(el);

  const walker = document.createTreeWalker(
    el,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT
  );
  let curr = walker.nextNode();
  while (curr) {
    if (curr.nodeType === Node.TEXT_NODE) {
      if (mode === "translate") translateTextNode(curr as Text);
      else restoreTextNode(curr as Text);
    } else if (curr.nodeType === Node.ELEMENT_NODE) {
      if (mode === "translate") translateElementAttrs(curr as Element);
      else restoreElementAttrs(curr as Element);
    }
    curr = walker.nextNode();
  }
}

export function I18nBridge({ language }: { language: AppLanguage }) {
  useEffect(() => {
    document.documentElement.lang = language;
    try {
      localStorage.setItem("omnicontrol_lang", language);
    } catch {
      // Ignoruj brak dostępu do localStorage
    }

    const root = document.getElementById("root") ?? document.body;
    if (!root) return;

    if (language === "pl") {
      walkSubtree(root, "restore");
      return;
    }

    walkSubtree(root, "translate");

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "characterData" && m.target.nodeType === Node.TEXT_NODE) {
          translateTextNode(m.target as Text);
        } else if (m.type === "attributes" && m.target.nodeType === Node.ELEMENT_NODE) {
          translateElementAttrs(m.target as Element);
        } else if (m.type === "childList") {
          for (const added of m.addedNodes) {
            walkSubtree(added, "translate");
          }
        }
      }
    });

    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    });

    return () => {
      observer.disconnect();
    };
  }, [language]);

  return null;
}
