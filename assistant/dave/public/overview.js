// Use the existing account handle for display without adding a profile field.
export function profileLabel(email) {
  const handle = email.split("@")[0].split("+")[0];
  const parts = handle.split(/[._-]+/).filter(Boolean);
  return {
    name: parts.map(word => word[0].toUpperCase() + word.slice(1)).join(" ") || "My profile",
    initials: parts.slice(0, 2).map(word => word[0]).join("").toUpperCase() || "D",
  };
}

export function buildAgenda(tasks, reminders, slots = []) {
  // Plan snapshots may contain a task that has since been completed.
  const finished = new Set(tasks.filter(t => t.status !== "pending").map(t => t.id));
  const events = slots.filter(s => !finished.has(s.task_id)).map(s => ({
    title: s.title, tool: "plan", at: new Date(s.start), until: new Date(s.end),
  }));
  for (const reminder of reminders) {
    if (reminder.acknowledged) continue;
    const at = new Date(reminder.due_at);
    events.push({ title: reminder.title, tool: "reminder", at, until: at });
  }
  return events.filter(event => Number.isFinite(+event.at) && Number.isFinite(+event.until))
    .sort((a, b) => a.at - b.at);
}
