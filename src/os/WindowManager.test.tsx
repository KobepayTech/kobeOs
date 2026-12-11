import { lazy, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { WindowManager } from './WindowManager';
import { useOSStore } from './store';
import { appCatalogue } from './registry';

function DraftForm() {
  const [draft, setDraft] = useState('');
  return <input aria-label="Unsaved fixture text" value={draft} onChange={event => setDraft(event.target.value)} />;
}

afterEach(() => {
  cleanup();
  useOSStore.setState({ windows: [], apps: appCatalogue });
});

it('keeps unsaved application state when the title-bar Minimize button is used', async () => {
  const settings = appCatalogue.find(app => app.id === 'settings')!;
  useOSStore.setState({ windows: [], apps: [{ ...settings, component: lazy(async () => ({ default: DraftForm })) }] });
  const original = useOSStore.getState().launchApp('settings');
  expect(original).toBeTruthy();
  render(<WindowManager />);
  const field = await screen.findByRole('textbox', { name: 'Unsaved fixture text' });
  fireEvent.change(field, { target: { value: 'Keep this draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Minimize window' }));
  expect(field).not.toBeVisible();
  expect(useOSStore.getState().windows[0].id).toBe(original!.id);
  act(() => { useOSStore.getState().launchApp('settings'); });
  expect(screen.getByRole('textbox', { name: 'Unsaved fixture text' })).toHaveValue('Keep this draft');
});
