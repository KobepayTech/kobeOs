import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useOSStore } from '@/os/store';
import type { WindowInstance } from '@/os/types';
import TaskManager from './index';

const manager: WindowInstance = {
  id: 'manager', appId: 'task-manager', title: 'Task Manager', isMinimized: false, isFocused: true,
  isMaximized: false, x: 0, y: 0, width: 500, height: 500, minWidth: 300, minHeight: 200, zIndex: 1,
};
const state = useOSStore.getState();
afterEach(() => useOSStore.setState({ windows: state.windows, nextZIndex: state.nextZIndex }));

it('reflects real KobeOS windows and restores them without any fake device process controls', () => {
  useOSStore.setState({
    windows: [manager, {
      ...manager, id: 'notes', appId: 'notepad', title: 'Draft note', isMinimized: true, isFocused: false,
    }],
  });
  render(<TaskManager />);
  expect(screen.getByRole('heading', { name: 'Open windows (2)' })).toBeInTheDocument();
  expect(screen.getByText('Minimized')).toBeInTheDocument();
  expect(screen.getByText(/doesn’t have access to device processes/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /end process|startup/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Switch to Draft note' }));
  expect(useOSStore.getState().windows.find(w => w.id === 'notes')).toMatchObject({ isMinimized: false, isFocused: true });
  act(() => useOSStore.getState().closeWindow('notes'));
  expect(screen.getByRole('heading', { name: 'Open windows (1)' })).toBeInTheDocument();
  expect(screen.queryByText('Draft note')).not.toBeInTheDocument();
});
