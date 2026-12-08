(function () {
  const RE = /(upgrade to keep chatting|you(?:\u2019|'|\s)?(?:ve|have)?\s*(?:hit|reached) (?:your|the|a)[^.]{0,40}limit|limit (?:reached|hit)|(?:out of|run out of) (?:free )?(?:messages|usage)|you(?:'|\u2019)re out of (?:free )?(?:messages|usage)|(?:usage|message|session|daily|free)[a-z ]{0,12}limit[^.]{0,80}reset)/i;
  const CONTENT = '[data-testid="user-message"],.font-user-message,.font-claude-message,.font-claude-response,.standard-markdown,.progressive-markdown,[data-is-streaming],[contenteditable="true"],textarea,nav,aside,pre,code';
  const SKIP = CONTENT + ',input,script,style,noscript';
  const text = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim();

  window.__acLimitRe = RE;
  window.__acBanner = () => {
    if (!document.body) return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!/limit|out of|keep chatting/i.test(node.nodeValue)) continue;
      let el = node.parentElement;
      if (!el || el.closest(SKIP) || !el.getClientRects().length) continue;
      let found = null;
      for (let i = 0; i < 6 && el && el !== document.body && !el.querySelector(CONTENT); i++, el = el.parentElement) {
        const t = text(el);
        if (t.length > 300) break;
        if (RE.test(t) && /reset|until|upgrade|keep chatting|try again|usage/i.test(t)) found = t;
      }
      if (found) return found;
    }
    return null;
  };
})();