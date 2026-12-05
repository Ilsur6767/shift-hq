export function turnFor(task, job) {
  return task.agentChat?.find(({ id }) => id === job.id);
}

export function rememberTurn(task, job, prompt, previous) {
  const history = [...(task.agentChat ?? [])];
  if (previous && previous.requestedById === job.requestedById && task.apiResult?.jobId === previous.id &&
      !history.some(({ id }) => id === previous.id)) {
    history.push({
      id: previous.id, requesterId: previous.requestedById, agentId: previous.agentId, agentName: previous.agentName,
      prompt: task.brief || task.title, reply: task.apiResult.text, at: previous.queuedAt,
    });
  }
  for (const turn of history) {
    if (turn.requesterId === job.requestedById && turn.proposal?.status === 'pending') turn.proposal.status = 'discarded';
  }
  history.push({ id: job.id, requesterId: job.requestedById, agentId: job.agentId, agentName: job.agentName, prompt, at: job.queuedAt });
  task.agentChat = history.slice(-24);
  trimConversation(task);
}

export function trimConversation(task) {
  const history = task.agentChat;
  while (history?.length > 2 && JSON.stringify(history).length > 12_000) history.shift();
}

export function dialogueContext(task, job) {
  const previous = (task.agentChat ?? []).filter(({ id, requesterId, reply }) =>
    id !== job.id && requesterId === job.requestedById && reply).slice(-8);
  return previous.flatMap((turn) => [
    { role: 'user', text: turn.prompt },
    { role: 'assistant', text: turn.reply, ...(turn.proposal && {
      proposed: turn.proposal.preview.map(({ text }) => text),
      status: turn.proposal.status,
    }) },
    ...(turn.completion ? [{ role: 'assistant', text: turn.completion.lines.join('\n') }] : []),
  ]);
}

export function viewTaskConversation(task, viewer, mayRead, isManager = false) {
  if (!task.agentChat?.length && !task.apiResult?.scopedTo) return task;
  const { agentChat, apiResult, ...publicTask } = task;
  const turns = mayRead ? (agentChat ?? []).filter(({ requesterId }) => requesterId === viewer)
    .map(({ requesterId: _owner, proposal, ...turn }) => ({
      ...turn, ...(proposal && { proposal: { id: proposal.id, status: proposal.status, preview: proposal.preview } }),
    })) : [];
  if (apiResult) {
    const { scopedTo, ...result } = apiResult;
    if (scopedTo && !isManager && (!mayRead || scopedTo !== viewer)) result.text = '';
    publicTask.apiResult = result;
  }
  if (turns.length) publicTask.agentChat = turns;
  return publicTask;
}
