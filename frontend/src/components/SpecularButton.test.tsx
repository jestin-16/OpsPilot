import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SpecularButton } from './SpecularButton';
import { Button } from './Button';

describe('SpecularButton', () => {
  it('renders label, applies pill radius, and falls back gracefully without WebGL2', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    render(<SpecularButton onClick={onClick}>New Project</SpecularButton>);
    const btn = screen.getByRole('button', { name: /new project/i });

    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain('specular-button--xs');
    expect(btn).toHaveAttribute('data-specular-fallback', 'true');
    expect(btn.style.getPropertyValue('--sb-radius')).toBe('999px');

    await user.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('respects disabled state and custom size/radius', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    render(
      <SpecularButton size="md" radius={18} disabled onClick={onClick}>
        Launch
      </SpecularButton>
    );
    const btn = screen.getByRole('button', { name: /launch/i });
    expect(btn).toBeDisabled();
    expect(btn.className).toContain('specular-button--md');
    expect(btn.style.getPropertyValue('--sb-radius')).toBe('18px');

    await user.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('Button (CSS specular rim)', () => {
  it('enables CSS specular rim on primary/secondary and skips it on ghost', () => {
    const { rerender } = render(<Button variant="primary">Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).className).toContain('op-specular-primary');

    rerender(<Button variant="secondary">Refresh</Button>);
    const sec = screen.getByRole('button', { name: 'Refresh' });
    expect(sec.className).toContain('op-specular');
    expect(sec.className).not.toContain('op-specular-primary');

    rerender(<Button variant="ghost">Cancel</Button>);
    expect(screen.getByRole('button', { name: 'Cancel' }).className).not.toContain('op-specular');
  });
});
