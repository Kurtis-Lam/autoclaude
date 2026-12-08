(function () {
  const RE = /(upgrade to keep chatting|keep chatting with claude|you(?:\u2019|'|\s)?(?:ve|have)?\s*(?:hit|reached) (?:your|the|a)[^.]{0,40}limit|limit (?:reached|hit)|(?:out of|run out of) (?:free )?(?:messages|usage)|you(?:'|\u2019)re out of (?:free )?(?:messages|usage)|free (?:messages|usage) (?:return|reset|renew)[^.]{0,40}|(?:usage|message|session|daily|free)[a-z ]{0,12}limit[^.]{0,80}reset)/i;
  const CONTENT = '[data-testid="user-message"],.font-user-message,.font-claude-message,.font-claude-response,.standard-markdown,.progressive-markdown,[data-is-streaming],[contenteditable="true"],textarea,nav,pre,code';
  const SKIP = CONTENT + ',input,script,style,noscript';
  const TRIGGER = /limit|out\s+of|keep\s+chatting|free\s+(?:messages|usage)/i;
  const CONFIRM = /reset|return|renew|until|upgrade|keep chatting|try again|usage|messages/i;
  const DIALOG = '[role="dialog"],[role="alertdialog"],[aria-modal="true"]';
  const text = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const shown = (e) => !!e.getClientRects().length;

  function fromDialog() {
    const l = document.querySelectorAll(DIALOG);
    for (let i = 0; i < l.length; i++) {
      if (!shown(l[i])) continue;
      const t = text(l[i]);
      if (t.length > 1500) continue;
      if (RE.test(t) && CONFIRM.test(t)) return t;
    }
    return null;
  }

  function fromTextNodes() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!TRIGGER.test(node.nodeValue)) continue;
      let el = node.parentElement;
      if (!el || el.closest(SKIP) || !shown(el)) continue;
      let found = null;
      for (let i = 0; i < 8 && el && el !== document.body && !el.querySelector(CONTENT); i++, el = el.parentElement) {
        const t = text(el);
        if (t.length > 400) break;
        if (RE.test(t) && CONFIRM.test(t)) found = t;
      }
      if (found) return found;
    }
    return null;
  }

  function nearComposer() {
    const boxes = document.querySelectorAll('div[contenteditable="true"],textarea');
    for (let b = 0; b < boxes.length; b++) {
      if (!shown(boxes[b])) continue;
      let node = boxes[b];
      for (let up = 0; up < 6 && node.parentElement && node.parentElement !== document.body; up++) {
        const parent = node.parentElement;
        for (let c = 0; c < parent.children.length; c++) {
          const sib = parent.children[c];
          if (sib === node || sib.contains(boxes[b]) || !shown(sib)) continue;
          const t = text(sib);
          if (t.length > 0 && t.length <= 400 && RE.test(t) && CONFIRM.test(t)) return t;
        }
        node = parent;
      }
    }
    return null;
  }

  window.__acLimitRe = RE;
  window.__acBanner = () => {
    if (!document.body) return null;
    return fromTextNodes() || fromDialog() || nearComposer();
  };
})();