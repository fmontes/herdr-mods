export const DOMAIN_KEY = "space.domains";
const DEFAULTS = [
  { id: "work", name: "Work", color: "ansi4" },
  { id: "business", name: "Business", color: "ansi5" },
  { id: "personal", name: "Personal", color: "muted" },
  { id: "experiments", name: "Experiments", color: "ansi2" },
  { id: "other", name: "Ungrouped", color: "muted" },
];

export const DOMAIN_COLORS = [
  { id: "ansi4", name: "Blue" }, { id: "ansi5", name: "Purple" },
  { id: "ansi2", name: "Green" }, { id: "ansi3", name: "Amber" },
  { id: "ansi1", name: "Rose" }, { id: "ansi6", name: "Teal" },
  { id: "muted", name: "Neutral" },
];
export const domainColor = group => group.color ?? DEFAULTS.find(g => g.id === group.id)?.color ?? "ansi6";

export function setDomainColor(state, id, color) {
  if (!DOMAIN_COLORS.some(c => c.id === color)) return state;
  return { ...state, groups: state.groups.map(g => g.id === id ? { ...g, color } : g) };
}

// Each computer keeps its own domains: this computer under DOMAIN_KEY, another
// machine under DOMAIN_KEY@<machine>.
export const domainKey = machine => machine ? `${DOMAIN_KEY}@${machine}` : DOMAIN_KEY;

// A machine's domains. The first time a machine is seen it starts from Herdr's
// defaults, keeping the default-domain assignments its spaces had in the old shared list.
export function readDomains(read, machine) {
  const own = read(domainKey(machine));
  if (!machine || own?.groups?.length) return domainState(own);
  const all = domainState(read(DOMAIN_KEY)), ids = new Set(DEFAULTS.map(g => g.id));
  const pick = (entries, mine) => Object.fromEntries(Object.entries(entries ?? {}).filter(([k, v]) => mine(k) && ids.has(v)));
  const onMachine = k => { try { return JSON.parse(k)[0] === machine; } catch { return false; } };
  return {
    groups: DEFAULTS.map(g => ({ ...g })),
    spaces: pick(all.spaces, k => k.startsWith(`${machine}/`)),
    repos: pick(all.repos, onMachine),
  };
}

export function domainState(value) {
  return value?.groups?.length ? value : { groups: DEFAULTS.map(g => ({ ...g })), spaces: {}, repos: {} };
}

export function suggestedDomain(row) {
  const name = row.w.name.toLowerCase();
  if (/^(dot|work)\//.test(name)) return "work";
  if (/^(biz|business)\//.test(name)) return "business";
  if (/^personal\//.test(name)) return "personal";
  if (/^(experiments?|exp)\//.test(name)) return "experiments";
  let path = row.folder ?? row.w.folder ?? "";
  if (row.g?.repo) {
    try { path = JSON.parse(row.g.repo)[1] || path; } catch {}
  }
  path = path.replace(/\\/g, "/").toLowerCase();
  if (/\/(dotcms|work)(\/|$)/.test(path)) return "work";
  if (/\/business(\/|$)/.test(path)) return "business";
  if (/\/personal(\/|$)/.test(path)) return "personal";
  if (/\/experiments?(\/|$)/.test(path)) return "experiments";
  return "other";
}

export function domainOf(row, state) {
  const id = state.spaces[row.w.id] ?? state.repos[row.g?.repo] ?? suggestedDomain(row);
  return state.groups.some(g => g.id === id) ? id : "other";
}

export function assignDomain(state, row, id) {
  const next = { ...state, spaces: { ...state.spaces }, repos: { ...state.repos } };
  if (id === null) delete next.spaces[row.w.id];
  else next.spaces[row.w.id] = id;
  // A repository's main space sets the default for its future worktrees.
  if (row.g?.repo && !row.g.linked) {
    if (id === null) delete next.repos[row.g.repo];
    else next.repos[row.g.repo] = id;
  }
  return next;
}

export function removeDomain(state, id) {
  if (id === "other") return state;
  const move = entries => Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, value === id ? "other" : value]));
  return { groups: state.groups.filter(g => g.id !== id), spaces: move(state.spaces), repos: move(state.repos) };
}

export function domainBuckets(rows, state) {
  return state.groups.map(group => {
    const members = rows.filter(row => domainOf(row, state) === group.id);
    const parents = new Set(members.filter(row => row.g && !row.g.linked).map(row => row.g.repo));
    return { ...group, rows: members.map(row => row.tree && !parents.has(row.g?.repo) ? { ...row, tree: null } : row) };
  }).filter(group => group.rows.length);
}
