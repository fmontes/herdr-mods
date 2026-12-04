const clean = text => (text ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// Match Herdr's tab-bar labels instead of showing unnamed tabs' numeric names.
export function tabLabel(tab, lead) {
  const program = lead?.program?.name;
  const base = tab.named ? tab.name : program ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== program && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === program || !tab.named) && telling ? live : base;
}
