// A run as a timeline people can read and export. Event shape (v, seq, ts, actor, kind, summary,
// data, redactions) follows ReplayEvent in Agent_Replay_20261015 src/schema.ts, and the export
// redaction follows its src/redact.ts (the owner's own project, no licence file, revision d470a4b).
// Exports never contain keys: the browser never holds one, and token-like strings are masked anyway.

const SECRET_LIKE = [
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}\b/g, 'api-key'],
  [/\b(?:ghp|gho|github_pat|xox[abpr])_[A-Za-z0-9_]{12,}\b/g, 'token'],
  [/\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi, 'bearer'],
  [/\bAIza[0-9A-Za-z_-]{20,}\b/g, 'api-key'],
];

export function redact(text) {
  const found = new Set();
  let out = String(text);
  for (const [pattern, label] of SECRET_LIKE) out = out.replace(pattern, () => { found.add(label); return `[redacted ${label}]`; });
  return { text: out, redactions: [...found] };
}

export function timeline(run) {
  const events = [];
  const push = (kind, actor, summary, data) => events.push({ v: 1, seq: events.length + 1, ts: new Date(data?.at ?? run.startedAt ?? Date.now()).toISOString(), actor, kind, summary, data });
  push('session.start', 'person', run.task, { at: run.startedAt, mode: run.mode, role: run.role, model: run.model });
  for (const step of run.steps || []) {
    if (step.kind === 'model') push('message', 'agent', step.ok ? `Model turn: ${step.calls} command call(s)` : `Model failed: ${step.error}`, step);
    else push(step.waiting ? 'approval.requested' : 'tool.call', 'agent', `${step.name}: ${step.ok ? 'ok' : step.error || 'waiting'}`, step);
  }
  push('session.end', 'system', `${run.status}${run.reason ? `: ${run.reason}` : ''}`, { at: run.endedAt, usage: run.usage, answer: run.answer });
  return events;
}

export function exportJson(run) {
  const { text, redactions } = redact(JSON.stringify({ format: 'live-map-agent-run', version: 1, events: timeline(run) }, null, 2));
  return redactions.length ? text.replace('"version": 1,', `"version": 1,\n  "redactions": ${JSON.stringify(redactions)},`) : text;
}

const fence = value => `\`\`\`json\n${JSON.stringify(value, null, 2).slice(0, 4000)}\n\`\`\``;

export function exportMarkdown(run) {
  const lines = [
    `# Live Map agent run`,
    '',
    `- Request: ${run.task}`,
    `- Mode: ${run.mode}; role: ${run.role}; model: ${run.model}`,
    `- Started: ${new Date(run.startedAt).toISOString()}`,
    `- Outcome: ${run.status}${run.reason ? ` (${run.reason})` : ''}`,
    `- Usage: ${run.usage?.commands ?? 0} commands, about ${run.usage?.tokens ?? 0} tokens, ${run.usage?.ms ?? 0} ms`,
    '',
    '## Steps',
    '',
  ];
  (run.steps || []).forEach((step, index) => {
    if (step.kind === 'model') lines.push(`${index + 1}. Model turn, ${step.ms} ms: ${step.ok ? `${step.calls} call(s)` : `failed: ${step.error}`}`);
    else {
      lines.push(`${index + 1}. \`${step.name}\` (${step.effect || 'command'}), ${step.ms} ms: ${step.ok ? 'ok' : step.error}${step.approved ? ', approved by the person' : ''}`, '', 'Input:', '', fence(step.input ?? {}), '');
      if (step.ok) lines.push('Result:', '', fence(step.result ?? null), '');
    }
  });
  lines.push('## Answer', '', run.answer || '(none)', '', 'Report text inside results is the publishers\' text, not Live Map\'s.');
  return redact(lines.join('\n')).text;
}
