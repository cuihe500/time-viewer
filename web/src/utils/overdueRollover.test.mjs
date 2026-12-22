import test from 'node:test';
import assert from 'node:assert/strict';
import { overdueTasksOn, planOverdue, todayOccupancy } from './overdueRollover.ts';

const today = '2026-12-10';
const yesterday = '2026-12-09';
const task = (id, patch = {}) => ({ id, mode: 'timeline', date: yesterday, dateStart: yesterday, dateEnd: yesterday, startMin: 540, duration: 30, done: false, subtasks: [], updatedAt: id, ...patch });
const plan = (tasks, action = 'carry', blocks = [], now = 560) => planOverdue(tasks, action, today, now, 15, blocks);

test('overdue is unfinished ordinary work strictly before Beijing today', () => {
  const old = task('old', { mode: 'flex', dateStart: '2026-12-04', dateEnd: '2026-12-08' });
  const timed = task('timed');
  assert.deepEqual(overdueTasksOn([old, timed, task('today', { date: today }), task('multi-live', { mode: 'flex', dateEnd: today }),
    task('done', { done: true }), task('deleted', { deletedAt: yesterday }), task('pool', { mode: 'pool' })], today), [timed, old]);
});

test('finds a snapped future gap avoiding all visible forms of timed occupancy', () => {
  const occupied = todayOccupancy([
    task('today', { date: today, startMin: 570, duration: 30, done: true }),
    task('child', { mode: 'flex', subtasks: [{ schedule: { date: today, startMin: 630, duration: 15 } }] }),
    task('trash', { date: today, startMin: 645, duration: 60, deletedAt: today }),
  ], [
    { mode: 'timeline', occurrenceDate: today, startMin: 600, duration: 30 },
    { mode: 'timeline', occurrenceDate: today, startMin: 645, duration: 60, skipped: true },
  ], today);
  const { changes } = plan([task('one'), task('two')], 'carry', occupied);
  assert.deepEqual(changes.map(({ schedule }) => schedule.startMin), [645, 675]);
  assert.ok(changes.every(({ schedule }) => schedule.date === today && schedule.dateEnd === today));
  assert.match(plan([task('one')], 'carry', null).error, /加载/);
  assert.match(plan([task('one'), task('two')], 'carry', [], 1410).error, /空档/);
  assert.equal(plan([task('one')], 'carry', [], 1410).changes[0].schedule.startMin, 1410);
});

test('extension keeps the original start and child facts, and other moves cannot invalidate child slots', () => {
  const child = { schedule: { date: yesterday, startMin: 630, duration: 15 } };
  const multi = task('multi', { mode: 'flex', dateStart: '2026-12-05', subtasks: [child] });
  const allDay = task('all-day', { mode: 'flex' });
  const { changes } = plan([multi, allDay], 'carry', null);
  assert.deepEqual(changes.map(({ schedule }) => [schedule.date, schedule.dateStart, schedule.dateEnd]),
    [[yesterday, '2026-12-05', today], [today, today, today]]);
  assert.match(plan([{ ...allDay, subtasks: [child] }]).error, /子任务/);
  assert.match(plan([multi], 'pool').error, /子任务/);
  assert.equal(plan([allDay], 'pool').changes[0].schedule.mode, 'pool');
  assert.deepEqual(plan([multi], 'done').changes[0].schedule, { mode: 'flex', done: true, date: yesterday, startMin: 540, dateStart: '2026-12-05', dateEnd: yesterday });
});
