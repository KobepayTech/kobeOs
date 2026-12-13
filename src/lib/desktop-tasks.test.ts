import { beforeEach, describe, expect, it } from 'vitest';
import { readDesktopTasks, saveDesktopTasks } from './desktop-tasks';

describe('desktop tasks', () => {
  beforeEach(() => localStorage.clear());

  it('starts empty and only restores real tasks for the same account', () => {
    expect(readDesktopTasks('first')).toEqual([]);
    const task = { id: '1', text: 'Check the property keys', completed: true };
    saveDesktopTasks('first', [task]);
    expect(readDesktopTasks('first')).toEqual([task]);
    expect(readDesktopTasks('other')).toEqual([]);
    expect(readDesktopTasks()).toEqual([]);
  });

  it('ignores invalid storage', () => {
    localStorage.setItem('kobeos.desktop.tasks:first', '{');
    expect(readDesktopTasks('first')).toEqual([]);
    localStorage.setItem('kobeos.desktop.tasks:first', '[null, {"id": 1}]');
    expect(readDesktopTasks('first')).toEqual([]);
  });
});
