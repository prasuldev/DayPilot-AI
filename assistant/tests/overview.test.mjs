import test from "node:test";
import assert from "node:assert/strict";
import { buildAgenda, profileLabel } from "../dave/public/overview.js";

test("the agenda merges plans and reminders in time order and skips completed work", () => {
  const tasks = [{id:1, status:"completed"}, {id:2, status:"pending"}];
  const reminders = [
    {title:"Upcoming", due_at:"2026-01-01T15:00:00+03:00"},
    {title:"Done", due_at:"2026-01-01T12:00:00Z", acknowledged:true},
  ];
  const slots = [1, 2].map(task_id => ({
    task_id, title:"Task " + task_id, start:"2026-01-01T13:00:00Z", end:"2026-01-01T14:00:00Z",
  }));
  const agenda = buildAgenda(tasks, reminders, slots);
  assert.deepEqual(agenda.map(event => event.title), ["Upcoming", "Task 2"]);
  assert.deepEqual(agenda.map(event => event.tool), ["reminder", "plan"]);
  assert.equal(agenda.filter(event => event.until > new Date("2026-01-01T13:30:00Z")).length, 1);
});

test("missing plans and malformed timestamps do not break an empty overview", () => {
  assert.deepEqual(buildAgenda([], []), []);
  assert.deepEqual(buildAgenda([], [{title:"Invalid", due_at:"bad date"}]), []);
});

test("the profile label excludes email routing tags and the domain", () => {
  assert.deepEqual(profileLabel("alex.morgan+test@example.com"), {name:"Alex Morgan", initials:"AM"});
  assert.equal(profileLabel("sam@example.com").initials, "S");
});
