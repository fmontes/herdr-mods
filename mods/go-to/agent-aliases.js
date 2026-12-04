export const AGENT_ALIASES_KEY = "agent.aliases";

export function agentAlias(aliases, address) {
  const name = aliases?.[address];
  return typeof name === "string" ? name : "";
}

export function agentName(agent, aliases) {
  return agentAlias(aliases, agent.address) || (agent.title ?? "").replace(/^[^\p{L}\p{N}[("'~/]+/u, "").trim() || agent.program?.name || agent.app || "agent";
}

export function setAgentAlias(aliases, address, value) {
  if (typeof address !== "string" || !address) throw new Error("This agent is no longer available.");
  const name = value.trim();
  if (name.length > 80) throw new Error("Use 80 characters or fewer.");
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error("Use a single-line name.");
  const next = { ...aliases };
  if (name) next[address] = name;
  else delete next[address];
  return next;
}
