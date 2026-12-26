import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Settings from './index';

describe('the installed Settings app language option', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { cleanup(); localStorage.clear(); });
  it('shows Language, switches to Kiswahili, and remembers the choice', () => {
    const first = render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kiswahili' }));
    expect(screen.getByText('Mipangilio')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Kiswahili' })).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('kobeos.setup.language')).toBe('sw');
    first.unmount();
    render(<Settings />);
    expect(screen.getByRole('button', { name: 'Lugha' })).toBeVisible();
  });
});
