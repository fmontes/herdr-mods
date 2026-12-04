const STATES = new Set(["working", "blocked", "done", "idle"]);

export function terminalAgent(terminal) {
  let status = typeof terminal.status === "string" ? terminal.status : terminal.status?.state ?? terminal.report?.state ?? terminal.reported?.state;
  if (terminal.state === "finished") status = terminal.exit_code || terminal.signal ? "blocked" : "done";
  if (status === "error") status = "blocked";
  return { ...terminal, title: terminal.title || terminal.name || terminal.template || "", status: STATES.has(status) ? status : "idle" };
}

export function agentTree(listed, terminals) {
  const nodes = new Map(terminals.map(t => [t.address, terminalAgent(t)]));
  const byAddress = new Map(listed.map(a => [a.address, a]));
  for (const agent of listed) nodes.set(agent.address, { ...nodes.get(agent.address), ...agent });
  const nested = agent => {
    const seen = new Set([agent.address]);
    let parent = nodes.get(agent.address)?.parent, owner;
    while (parent) {
      if (seen.has(parent)) return false;
      seen.add(parent);
      owner ??= byAddress.get(parent);
      parent = nodes.get(parent)?.parent;
    }
    return Boolean(owner && owner.space === agent.space);
  };
  const roots = listed.filter(a => !nested(a));
  const rootIds = new Set(roots.map(a => a.address));
  const children = new Map();
  for (const node of nodes.values()) {
    if (!node.parent || node.parent === node.address || rootIds.has(node.address)) continue;
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node);
  }
  const descendants = address => {
    const seen = new Set([address]), result = [];
    const visit = parent => {
      for (const child of children.get(parent) ?? []) {
        if (seen.has(child.address)) continue;
        seen.add(child.address);
        result.push(child);
        visit(child.address);
      }
    };
    visit(address);
    return result;
  };
  const bySpace = new Map();
  for (const root of roots) {
    if (!bySpace.has(root.space)) bySpace.set(root.space, []);
    bySpace.get(root.space).push(nodes.get(root.address));
    for (const child of descendants(root.address)) {
      child.space ??= root.space;
      child.tab ??= root.tab;
    }
  }
  return { roots, nodes, children, descendants, bySpace };
}

export function domainSummary(rows, tree) {
  const agents = rows.flatMap(row => tree.bySpace.get(row.w.id) ?? []);
  const all = new Map(agents.flatMap(a => [a, ...tree.descendants(a.address)]).map(a => [a.address, a]));
  return { agents: agents.length, spaces: rows.length, waiting: [...all.values()].filter(a => a.status === "blocked").length };
}

export function spaceLabel(row) {
  const label = row.w.name.replace(/^(?:dot|work|biz|business|personal|experiments?|exp)\//i, "");
  return row.tree || row.projectChild ? label.split(" · ").at(-1) : label;
}

export function spaceSections(rows, bySpace, descendants = () => []) {
  const sections = [];
  for (const row of rows) {
    if (row.tree && sections.length) sections.at(-1).rows.push(row);
    else sections.push({ label: spaceLabel(row), rows: [row] });
  }
  const prefixes = new Map();
  for (const section of sections) {
    if (section.rows.length !== 1 || section.rows[0].g?.linked || !section.label.includes(" · ")) continue;
    const prefix = section.label.split(" · ")[0];
    if (!prefixes.has(prefix)) prefixes.set(prefix, []);
    prefixes.get(prefix).push(section);
  }
  const grouped = new Set(), result = [];
  for (const section of sections) {
    if (grouped.has(section)) continue;
    const prefix = section.label.split(" · ")[0], siblings = prefixes.get(prefix);
    if (siblings?.length > 1 && siblings.includes(section)) {
      siblings.forEach(s => grouped.add(s));
      result.push({ label: prefix, virtual: true, rows: siblings.flatMap(s => s.rows.map(row => ({ ...row, projectChild: true }))) });
    } else result.push(section);
  }
  const priority = section => {
    const agents = section.rows.flatMap(row => bySpace.get(row.w.id) ?? []);
    return agents.some(a => a.status === "blocked" || descendants(a.address).some(child => child.status === "blocked")) ? 2 : agents.length ? 1 : 0;
  };
  return result.sort((a, b) => priority(b) - priority(a));
}

export const statusLabel = status => ({ working: "Running", blocked: "Waiting", done: "Done", idle: "Idle" })[status] ?? "Idle";
